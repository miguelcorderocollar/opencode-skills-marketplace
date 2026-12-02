import { loadConfig } from "./core/config.ts"
import type { Paths } from "./core/paths.ts"
import {
  addMarketplace,
  loadStatus,
  marketplaceFor,
  pluginSkills,
  removeMarketplace,
  resolveSkills,
  setPluginEnabled,
  setSettings,
  syncAll,
} from "./core/sync.ts"

type Option<T> = { title: string; value: T; description?: string; category?: string; disabled?: boolean }

export type Ui = {
  dialog: {
    alert(options: { title: string; message: string }): Promise<unknown>
    confirm(options: {
      title: string
      message: string
      label?: { confirm?: string; cancel?: string }
    }): Promise<boolean | undefined>
    prompt(options: { title: string; placeholder?: string }): Promise<string | undefined>
    select<T>(options: { title: string; current?: T; options: Option<T>[] }): Promise<T | undefined>
  }
  toast: {
    show(options: { title?: string; message: string; variant?: "info" | "success" | "warning" | "error"; duration?: number }): void
  }
}

const short = (commit?: string) => (commit ? commit.slice(0, 7) : "—")
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`
const clip = (text: string | undefined, max: number) =>
  !text ? "" : text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

function ago(timestamp?: number): string {
  if (!timestamp) return "never"
  const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`
  return `${Math.round(minutes / 1440)} days ago`
}

export function createMenu(ui: Ui, paths: Paths, onChange: () => void = () => {}) {
  const fail = (title: string, error: unknown) =>
    ui.dialog.alert({ title, message: error instanceof Error ? error.message : String(error) })

  async function pickMarketplace(title: string): Promise<string | undefined> {
    const config = loadConfig(paths)
    if (!config.marketplaces.length) {
      ui.toast.show({ message: "No marketplaces yet. Add one first.", variant: "warning" })
      return undefined
    }
    return ui.dialog.select({
      title,
      options: config.marketplaces.map((entry) => {
        const manifest = marketplaceFor(paths, entry.id)
        const enabled = config.enabled[entry.id]?.length ?? 0
        return {
          title: manifest?.name ?? entry.id,
          value: entry.id,
          description: `${entry.id} · ${enabled} enabled${manifest ? ` of ${manifest.plugins.length}` : ""}`,
        }
      }),
    })
  }

  async function packages(marketplaceId: string) {
    let current: string | undefined
    for (;;) {
      const config = loadConfig(paths)
      const manifest = marketplaceFor(paths, marketplaceId)
      if (!manifest) return fail("Marketplace unavailable", "It has not been downloaded yet. Run “Update now” first.")
      const enabled = new Set(config.enabled[marketplaceId] ?? [])
      const picked = await ui.dialog.select<string>({
        title: `${manifest.name} · choose packages (Esc to go back)`,
        current,
        options: manifest.plugins.map((plugin) => {
          const unsupported = plugin.source.kind === "unsupported"
          const skills = unsupported || (plugin.source.kind === "git" && !enabled.has(plugin.name))
            ? undefined
            : pluginSkills(paths, marketplaceId, plugin).length
          return {
            title: `${enabled.has(plugin.name) ? "[x]" : "[ ]"} ${plugin.name}`,
            value: plugin.name,
            category: plugin.category,
            disabled: unsupported,
            description: [skills === undefined ? undefined : plural(skills, "skill"), clip(plugin.description, 90)]
              .filter(Boolean)
              .join(" · "),
          }
        }),
      })
      if (!picked) return
      current = picked
      const turnOn = !enabled.has(picked)
      try {
        ui.toast.show({ message: `${turnOn ? "Enabling" : "Disabling"} ${picked}…`, variant: "info" })
        await setPluginEnabled(paths, marketplaceId, picked, turnOn)
        const count = resolveSkills(paths).skills.filter((skill) => skill.plugin === picked).length
        ui.toast.show({
          message: turnOn ? `${picked} enabled (${plural(count, "skill")})` : `${picked} disabled`,
          variant: "success",
        })
        onChange()
      } catch (error) {
        await fail(`Could not ${turnOn ? "enable" : "disable"} ${picked}`, error)
      }
    }
  }

  async function update() {
    const config = loadConfig(paths)
    if (!config.marketplaces.length) return ui.toast.show({ message: "No marketplaces to update.", variant: "warning" })
    ui.toast.show({ message: "Updating marketplaces…", variant: "info", duration: 8000 })
    try {
      const results = await syncAll(paths)
      const lines = results.map((result) =>
        result.error
          ? `✗ ${result.name}: ${result.error}`
          : result.changed
            ? `↑ ${result.name}: ${short(result.previous)} → ${short(result.commit)}`
            : `✓ ${result.name}: already up to date (${short(result.commit)})`,
      )
      onChange()
      if (results.some((result) => result.error)) await ui.dialog.alert({ title: "Update finished with errors", message: lines.join("\n") })
      else ui.toast.show({ title: "Marketplaces updated", message: lines.join("\n"), variant: "success", duration: 6000 })
    } catch (error) {
      await fail("Update failed", error)
    }
  }

  async function add() {
    const source = await ui.dialog.prompt({
      title: "Add marketplace",
      placeholder: "owner/repo, a Git URL, or a local path (add #branch to pin)",
    })
    if (!source?.trim()) return
    try {
      ui.toast.show({ message: "Downloading marketplace…", variant: "info", duration: 8000 })
      const { entry, manifest } = await addMarketplace(paths, source)
      ui.toast.show({ message: `Added ${manifest.name} (${plural(manifest.plugins.length, "package")})`, variant: "success" })
      onChange()
      await packages(entry.id)
    } catch (error) {
      await fail("Could not add marketplace", error)
    }
  }

  async function remove() {
    const id = await pickMarketplace("Remove which marketplace?")
    if (!id) return
    const ok = await ui.dialog.confirm({
      title: "Remove marketplace",
      message: `Remove ${id} and disable all its packages?`,
      label: { confirm: "Remove", cancel: "Cancel" },
    })
    if (!ok) return
    removeMarketplace(paths, id)
    ui.toast.show({ message: `Removed ${id}`, variant: "success" })
    onChange()
  }

  async function settings() {
    for (;;) {
      const config = loadConfig(paths)
      const choice = await ui.dialog.select<"auto" | "interval">({
        title: "Settings",
        options: [
          { title: `Auto-update: ${config.autoUpdate ? "on" : "off"}`, value: "auto", description: "Check marketplaces when OpenCode starts and periodically" },
          { title: `Check interval: ${config.intervalHours} h`, value: "interval", description: "Minimum time between automatic checks" },
        ],
      })
      if (!choice) return
      if (choice === "auto") setSettings(paths, { autoUpdate: !config.autoUpdate })
      else {
        const answer = await ui.dialog.prompt({ title: "Check interval in hours", placeholder: String(config.intervalHours) })
        const hours = Number(answer)
        if (answer && Number.isFinite(hours) && hours > 0) setSettings(paths, { intervalHours: hours })
        else if (answer) ui.toast.show({ message: "Enter a positive number of hours.", variant: "warning" })
      }
    }
  }

  async function status() {
    const config = loadConfig(paths)
    const info = loadStatus(paths)
    const { skills, warnings } = resolveSkills(paths, config)
    const lines = [
      `Auto-update: ${config.autoUpdate ? `on, every ${config.intervalHours} h` : "off"}`,
      `Skills provided: ${skills.length}`,
      "",
    ]
    for (const entry of config.marketplaces) {
      const item = info.marketplaces[entry.id]
      lines.push(
        `${item?.name ?? entry.id}  (${entry.id}${entry.ref ? `#${entry.ref}` : ""})`,
        `  commit ${short(item?.commit)} · checked ${ago(item?.checkedAt)} · changed ${ago(item?.updatedAt)}`,
        `  enabled: ${(config.enabled[entry.id] ?? []).join(", ") || "none"}`,
      )
      if (item?.error) lines.push(`  last error: ${item.error}`)
    }
    if (!config.marketplaces.length) lines.push("No marketplaces added yet.")
    if (warnings.length) lines.push("", "Warnings:", ...warnings.map((warning) => `  ${warning}`))
    await ui.dialog.alert({ title: "Skills marketplace status", message: lines.join("\n") })
  }

  async function open() {
    let current: string | undefined
    for (;;) {
      const config = loadConfig(paths)
      const enabled = Object.values(config.enabled).reduce((sum, names) => sum + names.length, 0)
      const choice = await ui.dialog.select<string>({
        title: "Skills marketplace",
        current,
        options: [
          { title: "Packages", value: "packages", description: `${plural(enabled, "package")} enabled across ${plural(config.marketplaces.length, "marketplace")}` },
          { title: "Update now", value: "update", description: "Fetch the latest version of every marketplace" },
          { title: "Add marketplace", value: "add", description: "From GitHub (owner/repo), a Git URL or a local folder" },
          { title: "Remove marketplace", value: "remove" },
          { title: "Settings", value: "settings", description: `Auto-update ${config.autoUpdate ? "on" : "off"}` },
          { title: "Status", value: "status", description: "Versions, last check and warnings" },
        ],
      })
      if (!choice) return
      current = choice
      if (choice === "packages") {
        const id = await pickMarketplace("Which marketplace?")
        if (id) await packages(id)
      } else if (choice === "update") await update()
      else if (choice === "add") await add()
      else if (choice === "remove") await remove()
      else if (choice === "settings") await settings()
      else if (choice === "status") await status()
    }
  }

  return { open, packages, update, add, remove, settings, status }
}
