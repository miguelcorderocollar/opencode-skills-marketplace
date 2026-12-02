#!/usr/bin/env node
import { defaultPaths } from "./core/paths.ts"
import { loadConfig } from "./core/config.ts"
import {
  addMarketplace,
  findMarketplaceEntry,
  loadStatus,
  marketplaceFor,
  removeMarketplace,
  resolveSkills,
  setPluginEnabled,
  setSettings,
  syncAll,
} from "./core/sync.ts"

const paths = defaultPaths()
const [command, ...args] = process.argv.slice(2)

const usage = `opencode-skills-marketplace <command>

  add <owner/repo | url | path>[#ref]   add a marketplace and download it
  remove <marketplace>                  remove a marketplace
  list [marketplace]                    list marketplaces, or the packages of one
  enable <marketplace> <package...>     turn packages on
  disable <marketplace> <package...>    turn packages off
  update                                fetch the latest version of every marketplace
  skills                                list the skills that are currently provided
  status                                versions and last check
  auto <on|off> | interval <hours>      update settings
`

function marketplace(idOrName: string | undefined) {
  if (!idOrName) throw new Error("Missing marketplace")
  const entry = findMarketplaceEntry(paths, loadConfig(paths), idOrName)
  if (!entry) throw new Error(`Unknown marketplace "${idOrName}"`)
  return entry
}

async function main() {
  const config = loadConfig(paths)
  switch (command) {
    case "add": {
      const { entry, manifest } = await addMarketplace(paths, args[0] ?? "")
      console.log(`Added ${manifest.name} (${entry.id}) with ${manifest.plugins.length} packages`)
      break
    }
    case "remove":
      removeMarketplace(paths, marketplace(args[0]).id)
      break
    case "list": {
      if (args[0]) {
        const entry = marketplace(args[0])
        const enabled = new Set(config.enabled[entry.id] ?? [])
        for (const plugin of marketplaceFor(paths, entry.id)?.plugins ?? []) {
          console.log(`${enabled.has(plugin.name) ? "[x]" : "[ ]"} ${plugin.name}  ${plugin.description ?? ""}`.trimEnd())
        }
      } else {
        for (const entry of config.marketplaces) {
          console.log(`${entry.id}  ${marketplaceFor(paths, entry.id)?.name ?? ""}  ${(config.enabled[entry.id] ?? []).length} enabled`)
        }
      }
      break
    }
    case "enable":
    case "disable": {
      const entry = marketplace(args[0])
      if (args.length < 2) throw new Error("Missing package name")
      for (const name of args.slice(1)) await setPluginEnabled(paths, entry.id, name, command === "enable")
      break
    }
    case "update": {
      const results = await syncAll(paths)
      for (const result of results) {
        console.log(
          result.error
            ? `✗ ${result.id}: ${result.error}`
            : `${result.changed ? "↑" : "✓"} ${result.id} ${result.previous?.slice(0, 7) ?? ""}${result.changed ? " → " : " "}${result.commit?.slice(0, 7)}`,
        )
      }
      if (results.some((result) => result.error)) process.exitCode = 1
      break
    }
    case "skills": {
      const { skills, warnings } = resolveSkills(paths, config)
      for (const skill of skills) console.log(`${skill.id}  (${skill.plugin})`)
      for (const warning of warnings) console.error(`warning: ${warning}`)
      break
    }
    case "status": {
      const status = loadStatus(paths)
      console.log(`auto-update: ${config.autoUpdate ? `on, every ${config.intervalHours} h` : "off"}`)
      for (const entry of config.marketplaces) {
        const item = status.marketplaces[entry.id]
        console.log(`${entry.id}  ${item?.commit?.slice(0, 7) ?? "not downloaded"}  checked ${item?.checkedAt ? new Date(item.checkedAt).toISOString() : "never"}${item?.error ? `  error: ${item.error}` : ""}`)
      }
      break
    }
    case "auto":
      if (args[0] !== "on" && args[0] !== "off") throw new Error("Use: auto on|off")
      setSettings(paths, { autoUpdate: args[0] === "on" })
      break
    case "interval": {
      const hours = Number(args[0])
      if (!Number.isFinite(hours) || hours <= 0) throw new Error("Use: interval <hours>")
      setSettings(paths, { intervalHours: hours })
      break
    }
    default:
      console.log(usage)
      if (command && command !== "help" && command !== "--help") process.exitCode = 1
  }
}

main().catch((error) => {
  console.error((error as Error).message)
  process.exit(1)
})
