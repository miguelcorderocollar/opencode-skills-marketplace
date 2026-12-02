import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { loadConfig } from "../src/core/config.ts"
import { makePaths } from "../src/core/paths.ts"
import { resolveSkills } from "../src/core/sync.ts"
import { createMenu } from "../src/menu.ts"
import type { Ui } from "../src/menu.ts"

const root = mkdtempSync(join(tmpdir(), "skills-marketplace-menu-"))
after(() => rmSync(root, { recursive: true, force: true }))

function makeRepo(): string {
  const repo = join(root, "market")
  mkdirSync(join(repo, ".claude-plugin"), { recursive: true })
  mkdirSync(join(repo, "plugins/p/skills/one"), { recursive: true })
  writeFileSync(join(repo, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "menu-market", plugins: [{ name: "p", source: "./plugins/p", description: "pkg" }] }))
  writeFileSync(join(repo, "plugins/p/skills/one/SKILL.md"), "---\nname: one\ndescription: first\n---\nbody\n")
  const run = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo })
  run("init", "-q", "-b", "main")
  run("add", "-A")
  run("commit", "-q", "-m", "init")
  return repo
}

type Step = (request: { kind: string; title: string; options?: { title: string; value: unknown }[] }) => unknown

function scripted(steps: Step[]) {
  const log: string[] = []
  const next = (kind: string, request: { title: string; options?: { title: string; value: unknown }[] }) => {
    log.push(`${kind}:${request.title}`)
    const step = steps.shift()
    if (!step) throw new Error(`Unexpected ${kind} dialog: ${request.title}`)
    return step({ kind, ...request })
  }
  const ui: Ui = {
    dialog: {
      alert: async (request) => void next("alert", request),
      confirm: async (request) => next("confirm", request) as boolean,
      prompt: async (request) => next("prompt", request) as string | undefined,
      select: async (request) => next("select", request) as never,
    },
    toast: { show: (request) => void log.push(`toast:${request.message}`) },
  }
  return { ui, log, remaining: () => steps.length }
}

test("menu: add a marketplace, enable a package, then remove the marketplace", async () => {
  const repo = makeRepo()
  const paths = makePaths(join(root, "config.json"), join(root, "data"))
  let changes = 0
  const { ui, log, remaining } = scripted([
    () => "add", // main menu
    () => repo, // add prompt
    () => "p", // package list opens straight after adding: enable p
    () => undefined, // leave package list
    () => "remove", // main menu again
    () => loadConfig(paths).marketplaces[0].id, // pick marketplace to remove
    () => true, // confirm
    () => undefined, // leave main menu
  ])
  await createMenu(ui, paths, () => changes++).open()

  assert.equal(remaining(), 0)
  assert.ok(changes >= 3)
  assert.ok(log.some((line) => line.includes("p enabled (1 skill)")))
  assert.deepEqual(loadConfig(paths).marketplaces, [])
  assert.deepEqual(resolveSkills(paths).skills, [])
})

test("menu: settings toggle auto-update and validate the interval", async () => {
  const paths = makePaths(join(root, "config2.json"), join(root, "data2"))
  const { ui, log } = scripted([
    () => "settings",
    () => "auto",
    () => "interval",
    () => "not a number",
    () => "interval",
    () => "6",
    () => undefined,
    () => undefined,
  ])
  await createMenu(ui, paths).open()
  const config = loadConfig(paths)
  assert.equal(config.autoUpdate, false)
  assert.equal(config.intervalHours, 6)
  assert.ok(log.some((line) => line.includes("positive number")))
})
