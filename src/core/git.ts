import { execFile } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"

export type RepoSync = { commit: string; previous?: string; changed: boolean }

function git(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: 5 * 60_000,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout.trim())
        const detail = (stderr || stdout || error.message).trim().split("\n").slice(-4).join(" | ")
        reject(new Error(`git ${args[0]} failed: ${detail}`))
      },
    )
  })
}

async function head(dir: string): Promise<string | undefined> {
  try {
    return await git(["rev-parse", "HEAD"], dir)
  } catch {
    return undefined
  }
}

/**
 * Makes `dir` a shallow checkout of `url` at `ref` (default branch when omitted).
 * The directory is a disposable cache owned by this plugin, so local changes are discarded.
 */
export async function syncRepo(url: string, dir: string, ref?: string): Promise<RepoSync> {
  const fresh = !existsSync(`${dir}/.git`)
  try {
    if (fresh) {
      mkdirSync(dir, { recursive: true })
      await git(["init", "-q"], dir)
      await git(["remote", "add", "origin", url], dir)
    } else {
      await git(["remote", "set-url", "origin", url], dir)
    }
    const previous = fresh ? undefined : await head(dir)
    await git(["fetch", "--quiet", "--depth", "1", "--force", "origin", ref || "HEAD"], dir)
    await git(["reset", "--quiet", "--hard", "FETCH_HEAD"], dir)
    await git(["clean", "-fdxq"], dir)
    const commit = await git(["rev-parse", "HEAD"], dir)
    return { commit, previous, changed: previous !== commit }
  } catch (error) {
    if (fresh) rmSync(dir, { recursive: true, force: true })
    throw error
  }
}
