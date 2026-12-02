import { homedir } from "node:os"
import { join } from "node:path"

export type Paths = {
  config: string
  data: string
  status: string
  stamp: string
  lock: string
  cache: string
  repo(marketplaceId: string): string
  external(marketplaceId: string, pluginName: string): string
}

export function makePaths(configFile: string, dataDir: string): Paths {
  const cache = join(dataDir, "cache")
  return {
    config: configFile,
    data: dataDir,
    status: join(dataDir, "status.json"),
    stamp: join(dataDir, ".changed"),
    lock: join(dataDir, ".lock"),
    cache,
    repo: (id) => join(cache, id, "repo"),
    external: (id, name) => join(cache, id, "external", name.replace(/[^A-Za-z0-9._-]/g, "_")),
  }
}

export function defaultPaths(env: NodeJS.ProcessEnv = process.env): Paths {
  const configHome = env.XDG_CONFIG_HOME || join(homedir(), ".config")
  const dataHome = env.XDG_DATA_HOME || join(homedir(), ".local", "share")
  return makePaths(
    env.OPENCODE_SKILLS_MARKETPLACE_CONFIG || join(configHome, "opencode", "skills-marketplace.json"),
    env.OPENCODE_SKILLS_MARKETPLACE_DATA || join(dataHome, "opencode", "skills-marketplace"),
  )
}
