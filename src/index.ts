import { Plugin, Skill } from "@opencode/plugin"
import { defaultPaths } from "./core/paths.ts"
import { needsCheck, readStamp, resolveSkills, syncAll } from "./core/sync.ts"
import type { ResolvedSkill } from "./core/marketplace.ts"

const POLL_MS = 2_000
const CHECK_MS = 60 * 60_000

export default Plugin.define({
  id: "skills-marketplace",
  async setup(ctx) {
    const paths = defaultPaths()
    let current: ResolvedSkill[] = []
    let lastStamp = readStamp(paths)

    const load = () => {
      const { skills, warnings } = resolveSkills(paths)
      for (const warning of warnings) console.warn(`[skills-marketplace] ${warning}`)
      current = skills
    }

    load()
    await ctx.skill.transform((editor) => {
      for (const skill of current) {
        if (editor.get(skill.id)) {
          console.warn(`[skills-marketplace] skill "${skill.id}" skipped, another source already defines it`)
          continue
        }
        editor.add({
          id: Skill.ID.make(skill.id),
          name: Skill.Name.make(skill.name),
          description: skill.description,
          path: Skill.Info.fields.path.make(skill.path),
          content: skill.content,
          ...(skill.autoinvoke === false ? { autoinvoke: false } : {}),
        })
      }
    })

    const refresh = async () => {
      load()
      await ctx.skill.reload()
    }

    const autoUpdate = async () => {
      if (!needsCheck(paths)) return
      try {
        const results = await syncAll(paths, { auto: true })
        for (const result of results) {
          if (result.error) console.warn(`[skills-marketplace] ${result.id}: ${result.error}`)
          else if (result.changed) console.log(`[skills-marketplace] ${result.id} updated to ${result.commit?.slice(0, 7)}`)
        }
      } catch (error) {
        console.warn(`[skills-marketplace] update skipped: ${(error as Error).message}`)
      }
    }

    // The TUI menu and CLI write to the same files; the stamp tells this process to re-read them.
    const poll = setInterval(() => {
      const stamp = readStamp(paths)
      if (stamp === lastStamp) return
      lastStamp = stamp
      void refresh().catch((error) => console.warn(`[skills-marketplace] reload failed: ${(error as Error).message}`))
    }, POLL_MS)
    const check = setInterval(() => void autoUpdate(), CHECK_MS)
    void autoUpdate()

    return () => {
      clearInterval(poll)
      clearInterval(check)
    }
  },
})
