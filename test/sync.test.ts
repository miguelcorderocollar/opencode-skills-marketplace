import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after, test } from "node:test"
import { loadConfig, parseSource } from "../src/core/config.ts"
import { makePaths } from "../src/core/paths.ts"
import {
  addMarketplace,
  needsCheck,
  readStamp,
  removeMarketplace,
  resolveSkills,
  setPluginEnabled,
  setSettings,
  syncAll,
} from "../src/core/sync.ts"

const root = mkdtempSync(join(tmpdir(), "skills-marketplace-"))
after(() => rmSync(root, { recursive: true, force: true }))

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, encoding: "utf8" }).trim()
}

function write(repo: string, path: string, contents: string) {
  const file = join(repo, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, contents)
}

const skill = (name: string, description: string, body = "Body") => `---\nname: ${name}\ndescription: "${description}"\n---\n${body}\n`

function makeMarketplace(name: string): string {
  const repo = join(root, name)
  mkdirSync(repo, { recursive: true })
  git(repo, "init", "-q", "-b", "main")
  write(
    repo,
    ".claude-plugin/marketplace.json",
    JSON.stringify({
      name: "demo-market",
      plugins: [
        { name: "alpha", source: "./plugins/alpha", description: "Alpha package", category: "demo" },
        { name: "beta", source: "./plugins/beta" },
        { name: "escape", source: "../outside" },
        { name: "remote", source: { source: "npm", package: "x" } },
      ],
    }),
  )
  write(repo, "plugins/alpha/skills/alpha-one/SKILL.md", skill("alpha-one", "First alpha skill", "Alpha body v1"))
  write(repo, "plugins/alpha/skills/alpha-one/references/notes.md", "notes")
  write(repo, "plugins/alpha/cowork/variant/skills/cowork-only/SKILL.md", skill("cowork-only", "Must not load"))
  write(repo, "plugins/beta/skills/group/beta-one/SKILL.md", skill("beta-one", "Nested beta skill"))
  write(repo, "plugins/beta/skills/alpha-one/SKILL.md", skill("alpha-one", "Duplicate id"))
  git(repo, "add", "-A")
  git(repo, "commit", "-q", "-m", "init")
  return repo
}

function freshPaths(label: string) {
  return makePaths(join(root, label, "config.json"), join(root, label, "data"))
}

test("parseSource understands the common forms", () => {
  assert.deepEqual(parseSource("acme/team-skills"), {
    id: "acme-team-skills",
    url: "https://github.com/acme/team-skills.git",
    ref: undefined,
  })
  assert.equal(parseSource("https://github.com/acme/skills.git#v2").ref, "v2")
  assert.equal(parseSource("git@github.com:acme/skills.git").url, "git@github.com:acme/skills.git")
  assert.equal(parseSource("git@github.com:acme/skills.git").id, "acme-skills")
  assert.throws(() => parseSource("nonsense"), /Unrecognised/)
})

test("add, enable, resolve, update and remove a marketplace", async () => {
  const repo = makeMarketplace("market-a")
  const paths = freshPaths("a")

  const { entry, manifest } = await addMarketplace(paths, repo)
  assert.equal(manifest.name, "demo-market")
  assert.equal(manifest.plugins.length, 4)
  assert.equal(manifest.plugins.find((plugin) => plugin.name === "escape")?.source.kind, "unsupported")
  assert.deepEqual(resolveSkills(paths).skills, [])

  await setPluginEnabled(paths, entry.id, "alpha", true)
  let resolved = resolveSkills(paths)
  assert.deepEqual(resolved.skills.map((item) => item.id), ["alpha-one"])
  assert.equal(resolved.skills[0].content, "Alpha body v1")
  assert.equal(resolved.skills[0].description, "First alpha skill")
  assert.match(resolved.skills[0].path, /alpha-one[/\\]SKILL\.md$/)

  await setPluginEnabled(paths, entry.id, "beta", true)
  resolved = resolveSkills(paths)
  assert.deepEqual(resolved.skills.map((item) => item.id).sort(), ["alpha-one", "beta-one"])
  assert.ok(resolved.warnings.some((warning) => warning.includes('"alpha-one" skipped')))

  await assert.rejects(setPluginEnabled(paths, entry.id, "escape", true), /escapes/)
  await assert.rejects(setPluginEnabled(paths, entry.id, "remote", true), /unsupported/)
  await assert.rejects(setPluginEnabled(paths, entry.id, "missing", true), /not listed/)

  const before = readStamp(paths)
  const [unchanged] = await syncAll(paths)
  assert.equal(unchanged.changed, false)

  write(repo, "plugins/alpha/skills/alpha-one/SKILL.md", skill("alpha-one", "First alpha skill", "Alpha body v2"))
  write(repo, "plugins/alpha/skills/alpha-two/SKILL.md", skill("alpha-two", "Second alpha skill"))
  git(repo, "add", "-A")
  git(repo, "commit", "-q", "-m", "update")
  const [updated] = await syncAll(paths)
  assert.equal(updated.changed, true)
  assert.notEqual(updated.commit, updated.previous)
  assert.ok(readStamp(paths) >= before)
  resolved = resolveSkills(paths)
  assert.equal(resolved.skills.find((item) => item.id === "alpha-one")?.content, "Alpha body v2")
  assert.ok(resolved.skills.some((item) => item.id === "alpha-two"))

  await setPluginEnabled(paths, entry.id, "beta", false)
  assert.deepEqual(loadConfig(paths).enabled[entry.id], ["alpha"])

  removeMarketplace(paths, entry.id)
  assert.deepEqual(loadConfig(paths).marketplaces, [])
  assert.deepEqual(resolveSkills(paths).skills, [])
})

test("adding the same marketplace twice or a broken source fails cleanly", async () => {
  const repo = makeMarketplace("market-b")
  const paths = freshPaths("b")
  await addMarketplace(paths, repo)
  await assert.rejects(addMarketplace(paths, repo), /already added/)

  const empty = join(root, "no-manifest")
  mkdirSync(empty, { recursive: true })
  git(empty, "init", "-q", "-b", "main")
  write(empty, "README.md", "hi")
  git(empty, "add", "-A")
  git(empty, "commit", "-q", "-m", "init")
  await assert.rejects(addMarketplace(paths, empty), /No marketplace\.json/)
  assert.equal(loadConfig(paths).marketplaces.length, 1)

  await assert.rejects(addMarketplace(paths, join(root, "does-not-exist")), /git/)
})

test("a pinned ref is honoured and kept across updates", async () => {
  const repo = makeMarketplace("market-c")
  const first = git(repo, "rev-parse", "HEAD")
  const paths = freshPaths("c")
  const { entry } = await addMarketplace(paths, `${repo}#${first}`)
  assert.equal(entry.ref, first)

  write(repo, "plugins/alpha/skills/alpha-one/SKILL.md", skill("alpha-one", "changed", "later"))
  git(repo, "add", "-A")
  git(repo, "commit", "-q", "-m", "later")
  const [result] = await syncAll(paths)
  assert.equal(result.changed, false)
  assert.equal(result.commit, first)
})

test("needsCheck follows the interval and the auto-update switch", async () => {
  const repo = makeMarketplace("market-d")
  const paths = freshPaths("d")
  assert.equal(needsCheck(paths), false)
  await addMarketplace(paths, repo)
  assert.equal(needsCheck(paths), false)
  assert.equal(needsCheck(paths, loadConfig(paths), Date.now() + 25 * 3_600_000), true)
  setSettings(paths, { autoUpdate: false })
  assert.equal(needsCheck(paths, loadConfig(paths), Date.now() + 25 * 3_600_000), false)
  setSettings(paths, { autoUpdate: true, intervalHours: 48 })
  assert.equal(needsCheck(paths, loadConfig(paths), Date.now() + 25 * 3_600_000), false)
})

test("config survives a corrupt file", () => {
  const paths = freshPaths("e")
  mkdirSync(dirname(paths.config), { recursive: true })
  writeFileSync(paths.config, "{ not json")
  assert.deepEqual(loadConfig(paths).marketplaces, [])
  writeFileSync(paths.config, JSON.stringify({ intervalHours: -3, enabled: { x: "bad" }, marketplaces: [{ id: 1 }] }))
  const config = loadConfig(paths)
  assert.equal(config.intervalHours, 24)
  assert.deepEqual(config.enabled, { x: [] })
  assert.deepEqual(config.marketplaces, [])
  assert.equal(readFileSync(paths.config, "utf8").includes("intervalHours"), true)
})
