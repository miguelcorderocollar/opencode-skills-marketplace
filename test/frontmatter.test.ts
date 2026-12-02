import assert from "node:assert/strict"
import { test } from "node:test"
import { parseSkillFile } from "../src/core/frontmatter.ts"

test("parses quoted descriptions and ignores nested metadata", () => {
  const { data, body } = parseSkillFile(`---
name: project-onboarding
description: "Use when a user says \\"set up\\" the project, e.g. #1 help."
metadata:
  author: "Jane"
  version: "0.3.0"
disable-model-invocation: true
---

# Body

text
`)
  assert.equal(data.name, "project-onboarding")
  assert.equal(data.description, 'Use when a user says "set up" the project, e.g. #1 help.')
  assert.equal(data["disable-model-invocation"], "true")
  assert.equal(data.author, undefined)
  assert.equal(body.trim(), "# Body\n\ntext")
})

test("parses folded and literal block scalars", () => {
  const { data } = parseSkillFile(`---
name: folded
description: >
  first line
  second line

  next paragraph
notes: |
  keep
  lines
---
body`)
  assert.equal(data.description, "first line second line\nnext paragraph")
  assert.equal(data.notes, "keep\nlines")
})

test("parses single quotes, plain scalars, comments and continuation lines", () => {
  const { data } = parseSkillFile(`---
name: 'it''s'
description: a plain value # trailing comment
long: first
  second
---
`)
  assert.equal(data.name, "it's")
  assert.equal(data.description, "a plain value")
  assert.equal(data.long, "first second")
})

test("returns the whole text when there is no frontmatter", () => {
  const { data, body } = parseSkillFile("# Just markdown")
  assert.deepEqual(data, {})
  assert.equal(body, "# Just markdown")
})
