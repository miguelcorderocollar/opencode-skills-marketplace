import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { Paths } from "./paths.ts"

export type MarketplaceEntry = {
  id: string
  source: string
  ref?: string
  autoUpdate?: boolean
}

export type Config = {
  version: 1
  autoUpdate: boolean
  intervalHours: number
  marketplaces: MarketplaceEntry[]
  enabled: Record<string, string[]>
}

export type ParsedSource = { id: string; url: string; ref?: string }

export function defaultConfig(): Config {
  return { version: 1, autoUpdate: true, intervalHours: 24, marketplaces: [], enabled: {} }
}

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

/**
 * Accepts `owner/repo`, `https://host/owner/repo(.git)`, `git@host:owner/repo.git`, or a
 * local path / file:// URL, each with an optional `#branch-tag-or-sha` suffix.
 */
export function parseSource(input: string): ParsedSource {
  let value = input.trim()
  if (!value) throw new Error("Marketplace source is empty")

  let ref: string | undefined
  const hash = value.lastIndexOf("#")
  if (hash > 0) {
    ref = value.slice(hash + 1) || undefined
    value = value.slice(0, hash)
  }

  if (value.startsWith("file://")) value = fileURLToPath(value)
  if (value.startsWith("~/")) value = join(homedir(), value.slice(2))
  if (isAbsolute(value)) {
    const path = resolve(value)
    const digest = createHash("sha1").update(path).digest("hex").slice(0, 6)
    return { id: `${slug(basename(path)) || "local"}-${digest}`, url: path, ref }
  }

  const short = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(value)
  if (short) return { id: slug(`${short[1]}-${short[2]}`), url: `https://github.com/${short[1]}/${short[2]}.git`, ref }

  const https = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(value)
  if (https) {
    const owner = https[1] === "github.com" ? "" : `${https[1]}-`
    return { id: slug(`${owner}${https[2]}`), url: value, ref }
  }

  const scp = /^[\w.-]+@([^:]+):(.+?)(?:\.git)?$/.exec(value)
  if (scp) {
    const owner = scp[1] === "github.com" ? "" : `${scp[1]}-`
    return { id: slug(`${owner}${scp[2]}`), url: value, ref }
  }

  throw new Error(`Unrecognised marketplace source: ${input}`)
}

export function loadConfig(paths: Paths): Config {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(paths.config, "utf8"))
  } catch {
    return defaultConfig()
  }
  const base = defaultConfig()
  if (!raw || typeof raw !== "object") return base
  const input = raw as Partial<Config>
  return {
    version: 1,
    autoUpdate: typeof input.autoUpdate === "boolean" ? input.autoUpdate : base.autoUpdate,
    intervalHours:
      typeof input.intervalHours === "number" && input.intervalHours > 0 ? input.intervalHours : base.intervalHours,
    marketplaces: Array.isArray(input.marketplaces)
      ? input.marketplaces.filter(
          (entry): entry is MarketplaceEntry =>
            !!entry && typeof entry.id === "string" && typeof entry.source === "string",
        )
      : [],
    enabled:
      input.enabled && typeof input.enabled === "object"
        ? Object.fromEntries(
            Object.entries(input.enabled).map(([id, names]) => [
              id,
              Array.isArray(names) ? names.filter((name) => typeof name === "string") : [],
            ]),
          )
        : {},
  }
}

export function writeFileAtomic(path: string, contents: string) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, contents)
  renameSync(temporary, path)
}

export function saveConfig(paths: Paths, config: Config) {
  writeFileAtomic(paths.config, `${JSON.stringify(config, null, 2)}\n`)
}

export function updateConfig(paths: Paths, change: (config: Config) => void): Config {
  const config = loadConfig(paths)
  change(config)
  saveConfig(paths, config)
  return config
}
