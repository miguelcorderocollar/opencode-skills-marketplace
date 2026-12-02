import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { loadConfig, parseSource, updateConfig, writeFileAtomic } from "./config.ts"
import type { Config, MarketplaceEntry } from "./config.ts"
import { syncRepo } from "./git.ts"
import { findSkillDirs, isInside, loadSkill, readMarketplace } from "./marketplace.ts"
import type { Marketplace, PluginEntry, ResolvedSkill } from "./marketplace.ts"
import type { Paths } from "./paths.ts"

export type MarketplaceStatus = {
  name?: string
  commit?: string
  previous?: string
  checkedAt?: number
  updatedAt?: number
  error?: string
}

export type Status = { marketplaces: Record<string, MarketplaceStatus> }

export type SyncResult = {
  id: string
  name: string
  commit?: string
  previous?: string
  changed: boolean
  error?: string
}

export function loadStatus(paths: Paths): Status {
  try {
    const raw = JSON.parse(readFileSync(paths.status, "utf8")) as Status
    if (raw && typeof raw === "object" && raw.marketplaces && typeof raw.marketplaces === "object") return raw
  } catch {}
  return { marketplaces: {} }
}

function saveStatus(paths: Paths, status: Status) {
  writeFileAtomic(paths.status, `${JSON.stringify(status, null, 2)}\n`)
}

export function touchStamp(paths: Paths) {
  mkdirSync(paths.data, { recursive: true })
  writeFileSync(paths.stamp, String(Date.now()))
}

export function readStamp(paths: Paths): number {
  try {
    return statSync(paths.stamp).mtimeMs
  } catch {
    return 0
  }
}

export function marketplaceFor(paths: Paths, id: string): Marketplace | undefined {
  const dir = paths.repo(id)
  if (!existsSync(dir)) return undefined
  try {
    return readMarketplace(dir)
  } catch {
    return undefined
  }
}

export function findMarketplaceEntry(paths: Paths, config: Config, idOrName: string): MarketplaceEntry | undefined {
  const needle = idOrName.toLowerCase()
  return (
    config.marketplaces.find((entry) => entry.id === needle) ??
    config.marketplaces.find((entry) => marketplaceFor(paths, entry.id)?.name.toLowerCase() === needle)
  )
}

function pluginRoot(paths: Paths, marketplaceId: string, entry: PluginEntry): string | undefined {
  if (entry.source.kind === "local") return entry.source.dir
  if (entry.source.kind === "git") {
    const base = paths.external(marketplaceId, entry.name)
    const dir = entry.source.subdir ? resolve(base, entry.source.subdir) : base
    return isInside(base, dir) ? dir : undefined
  }
  return undefined
}

export function pluginSkills(paths: Paths, marketplaceId: string, entry: PluginEntry): ResolvedSkill[] {
  const root = pluginRoot(paths, marketplaceId, entry)
  if (!root || !existsSync(root)) return []
  return findSkillDirs(root, entry.skillPaths).map((dir) => loadSkill(dir, entry.name))
}

export type Resolved = { skills: ResolvedSkill[]; warnings: string[] }

/** Reads the skills of every enabled package from the local cache. Never touches the network. */
export function resolveSkills(paths: Paths, config: Config = loadConfig(paths)): Resolved {
  const skills: ResolvedSkill[] = []
  const warnings: string[] = []
  const seen = new Map<string, string>()
  for (const mkt of config.marketplaces) {
    const names = config.enabled[mkt.id] ?? []
    if (!names.length) continue
    const manifest = marketplaceFor(paths, mkt.id)
    if (!manifest) {
      warnings.push(`${mkt.id}: marketplace is not downloaded yet`)
      continue
    }
    for (const name of names) {
      const entry = manifest.plugins.find((plugin) => plugin.name === name)
      if (!entry) {
        warnings.push(`${mkt.id}: package "${name}" is no longer listed`)
        continue
      }
      if (entry.source.kind === "unsupported") {
        warnings.push(`${mkt.id}/${name}: ${entry.source.reason}`)
        continue
      }
      for (const skill of pluginSkills(paths, mkt.id, entry)) {
        const owner = seen.get(skill.id)
        if (owner) {
          warnings.push(`${mkt.id}/${name}: skill "${skill.id}" skipped, already provided by ${owner}`)
          continue
        }
        seen.set(skill.id, `${mkt.id}/${name}`)
        skills.push(skill)
      }
    }
  }
  return { skills, warnings }
}

async function withLock<T>(paths: Paths, work: () => Promise<T>): Promise<T> {
  mkdirSync(dirname(paths.lock), { recursive: true })
  try {
    if (existsSync(paths.lock) && Date.now() - statSync(paths.lock).mtimeMs > 10 * 60_000) rmSync(paths.lock)
    writeFileSync(paths.lock, String(process.pid), { flag: "wx" })
  } catch {
    throw new Error("Another update is already running. Try again in a moment.")
  }
  try {
    return await work()
  } finally {
    rmSync(paths.lock, { force: true })
  }
}

async function syncExternals(paths: Paths, mkt: MarketplaceEntry, config: Config, manifest: Marketplace) {
  for (const name of config.enabled[mkt.id] ?? []) {
    const entry = manifest.plugins.find((plugin) => plugin.name === name)
    if (entry?.source.kind !== "git") continue
    await syncRepo(entry.source.url, paths.external(mkt.id, entry.name), entry.source.ref)
  }
}

async function syncOne(paths: Paths, config: Config, mkt: MarketplaceEntry, status: Status): Promise<SyncResult> {
  const now = Date.now()
  const previousStatus = status.marketplaces[mkt.id] ?? {}
  try {
    const repo = await syncRepo(mkt.source, paths.repo(mkt.id), mkt.ref)
    const manifest = readMarketplace(paths.repo(mkt.id))
    await syncExternals(paths, mkt, config, manifest)
    status.marketplaces[mkt.id] = {
      name: manifest.name,
      commit: repo.commit,
      previous: repo.changed ? repo.previous : previousStatus.previous,
      checkedAt: now,
      updatedAt: repo.changed ? now : previousStatus.updatedAt,
    }
    return { id: mkt.id, name: manifest.name, commit: repo.commit, previous: repo.previous, changed: repo.changed }
  } catch (error) {
    const message = (error as Error).message
    status.marketplaces[mkt.id] = { ...previousStatus, checkedAt: now, error: message }
    return { id: mkt.id, name: previousStatus.name ?? mkt.id, changed: false, error: message }
  }
}

/** Updates every marketplace (or only the ones with auto-update on) and records the outcome. */
export async function syncAll(paths: Paths, options: { auto?: boolean } = {}): Promise<SyncResult[]> {
  return withLock(paths, async () => {
    const config = loadConfig(paths)
    const status = loadStatus(paths)
    const results: SyncResult[] = []
    for (const mkt of config.marketplaces) {
      if (options.auto && mkt.autoUpdate === false) continue
      results.push(await syncOne(paths, config, mkt, status))
    }
    saveStatus(paths, status)
    if (results.some((result) => result.changed)) touchStamp(paths)
    return results
  })
}

export function needsCheck(paths: Paths, config: Config = loadConfig(paths), now = Date.now()): boolean {
  if (!config.autoUpdate) return false
  const status = loadStatus(paths)
  return config.marketplaces.some((mkt) => {
    if (mkt.autoUpdate === false) return false
    const checked = status.marketplaces[mkt.id]?.checkedAt
    return !checked || now - checked > config.intervalHours * 3_600_000
  })
}

export async function addMarketplace(paths: Paths, input: string): Promise<{ entry: MarketplaceEntry; manifest: Marketplace }> {
  const parsed = parseSource(input)
  const existing = loadConfig(paths).marketplaces.find((entry) => entry.id === parsed.id)
  if (existing) throw new Error(`Marketplace "${parsed.id}" is already added`)

  return withLock(paths, async () => {
    const entry: MarketplaceEntry = { id: parsed.id, source: parsed.url, ...(parsed.ref ? { ref: parsed.ref } : {}) }
    const status = loadStatus(paths)
    const result = await syncOne(paths, loadConfig(paths), entry, status)
    if (result.error) {
      rmSync(join(paths.cache, entry.id), { recursive: true, force: true })
      throw new Error(result.error)
    }
    const manifest = readMarketplace(paths.repo(entry.id))
    updateConfig(paths, (config) => {
      config.marketplaces.push(entry)
      config.enabled[entry.id] ??= []
    })
    saveStatus(paths, status)
    touchStamp(paths)
    return { entry, manifest }
  })
}

export function removeMarketplace(paths: Paths, id: string) {
  updateConfig(paths, (config) => {
    config.marketplaces = config.marketplaces.filter((entry) => entry.id !== id)
    delete config.enabled[id]
  })
  const status = loadStatus(paths)
  delete status.marketplaces[id]
  saveStatus(paths, status)
  rmSync(join(paths.cache, id), { recursive: true, force: true })
  touchStamp(paths)
}

export async function setPluginEnabled(paths: Paths, marketplaceId: string, plugin: string, enabled: boolean) {
  const manifest = marketplaceFor(paths, marketplaceId)
  const entry = manifest?.plugins.find((item) => item.name === plugin)
  if (enabled) {
    if (!manifest || !entry) throw new Error(`"${plugin}" is not listed in ${marketplaceId}`)
    if (entry.source.kind === "unsupported") throw new Error(`"${plugin}" cannot be installed: ${entry.source.reason}`)
    if (entry.source.kind === "git") {
      const source = entry.source
      await withLock(paths, () => syncRepo(source.url, paths.external(marketplaceId, entry.name), source.ref))
    }
  }
  updateConfig(paths, (config) => {
    const names = new Set(config.enabled[marketplaceId] ?? [])
    if (enabled) names.add(plugin)
    else names.delete(plugin)
    config.enabled[marketplaceId] = [...names].sort()
  })
  touchStamp(paths)
}

export function setSettings(paths: Paths, change: Partial<Pick<Config, "autoUpdate" | "intervalHours">>) {
  updateConfig(paths, (config) => Object.assign(config, change))
  touchStamp(paths)
}

export { loadConfig }
