import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve, sep } from "node:path"
import { parseSkillFile } from "./frontmatter.ts"

export type PluginSource =
  | { kind: "local"; dir: string }
  | { kind: "git"; url: string; ref?: string; subdir?: string }
  | { kind: "unsupported"; reason: string }

export type PluginEntry = {
  name: string
  description?: string
  version?: string
  category?: string
  source: PluginSource
  skillPaths?: string[]
}

export type Marketplace = {
  name: string
  description?: string
  plugins: PluginEntry[]
}

export type ResolvedSkill = {
  id: string
  name: string
  description: string
  path: string
  content: string
  autoinvoke?: boolean
  plugin: string
}

const MANIFESTS = [".claude-plugin/marketplace.json", ".github/plugin/marketplace.json", "marketplace.json"]

export function isInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target))
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel))
}

function strings(value: unknown): string[] | undefined {
  if (typeof value === "string") return [value]
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value as string[]
  return undefined
}

function toGitUrl(value: string): string {
  return /^[\w.-]+\/[\w.-]+$/.test(value) ? `https://github.com/${value}.git` : value
}

function resolveSource(repoDir: string, pluginRoot: string, raw: unknown): PluginSource {
  if (typeof raw === "string") {
    const dir = resolve(repoDir, pluginRoot, raw)
    if (!isInside(repoDir, dir)) return { kind: "unsupported", reason: "path escapes the marketplace repository" }
    return { kind: "local", dir }
  }
  if (raw && typeof raw === "object") {
    const source = raw as Record<string, unknown>
    const ref = typeof source.ref === "string" ? source.ref : typeof source.sha === "string" ? source.sha : undefined
    const kind = source.source
    if (kind === "github" && typeof source.repo === "string") return { kind: "git", url: toGitUrl(source.repo), ref }
    if (kind === "url" && typeof source.url === "string") return { kind: "git", url: toGitUrl(source.url), ref }
    if (kind === "git-subdir" && typeof source.url === "string" && typeof source.path === "string") {
      return { kind: "git", url: toGitUrl(source.url), ref, subdir: source.path }
    }
    return { kind: "unsupported", reason: `unsupported source type "${String(kind)}"` }
  }
  return { kind: "unsupported", reason: "missing source" }
}

export function readMarketplace(repoDir: string): Marketplace {
  const manifest = MANIFESTS.map((name) => join(repoDir, name)).find((path) => existsSync(path))
  if (!manifest) throw new Error("No marketplace.json found (looked in .claude-plugin/, .github/plugin/ and the repository root)")

  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(readFileSync(manifest, "utf8"))
  } catch (error) {
    throw new Error(`Invalid marketplace.json: ${(error as Error).message}`)
  }
  if (!Array.isArray(raw.plugins)) throw new Error("marketplace.json has no plugins array")

  const metadata = (raw.metadata ?? {}) as Record<string, unknown>
  const pluginRoot = typeof metadata.pluginRoot === "string" ? metadata.pluginRoot : ""
  const plugins: PluginEntry[] = []
  for (const item of raw.plugins as Record<string, unknown>[]) {
    if (!item || typeof item.name !== "string") continue
    plugins.push({
      name: item.name,
      description: typeof item.description === "string" ? item.description : undefined,
      version: typeof item.version === "string" ? item.version : undefined,
      category: typeof item.category === "string" ? item.category : undefined,
      source: resolveSource(repoDir, pluginRoot, item.source),
      skillPaths: strings(item.skills),
    })
  }
  return {
    name: typeof raw.name === "string" ? raw.name : "marketplace",
    description: typeof raw.description === "string" ? raw.description : undefined,
    plugins,
  }
}

function pluginManifestSkills(root: string): string[] | undefined {
  for (const name of ["plugin.json", ".claude-plugin/plugin.json"]) {
    const path = join(root, name)
    if (!existsSync(path)) continue
    try {
      return strings((JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>).skills)
    } catch {
      return undefined
    }
  }
  return undefined
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

function walkSkills(dir: string, depth: number, found: string[]) {
  if (isFile(join(dir, "SKILL.md"))) {
    found.push(dir)
    return
  }
  if (depth <= 0) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue
    walkSkills(join(dir, entry.name), depth - 1, found)
  }
}

/** Finds skill directories (the ones that contain a SKILL.md) inside a plugin. Symlinks are never followed. */
export function findSkillDirs(pluginRoot: string, skillPaths?: string[]): string[] {
  const paths = skillPaths ?? pluginManifestSkills(pluginRoot) ?? ["skills"]
  const found: string[] = []
  for (const rel of paths) {
    const dir = resolve(pluginRoot, rel)
    if (!isInside(pluginRoot, dir) || !isDirectory(dir)) continue
    walkSkills(dir, 3, found)
  }
  if (!found.length && isFile(join(pluginRoot, "SKILL.md"))) found.push(pluginRoot)
  return [...new Set(found)].sort()
}

export function loadSkill(dir: string, plugin: string): ResolvedSkill {
  const file = join(dir, "SKILL.md")
  const { data, body } = parseSkillFile(readFileSync(file, "utf8"))
  const id = dir.split(sep).pop() as string
  return {
    id,
    name: data.name || id,
    description: data.description ?? "",
    path: file,
    content: body.trim(),
    autoinvoke: data["disable-model-invocation"] === "true" ? false : undefined,
    plugin,
  }
}
