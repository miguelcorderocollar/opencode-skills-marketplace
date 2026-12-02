export type Frontmatter = Record<string, string>

export function parseSkillFile(text: string): { data: Frontmatter; body: string } {
  const source = text.replace(/^\uFEFF/, "")
  const match = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(source)
  if (!match) return { data: {}, body: source }
  return { data: parseTopLevel(match[1] ?? ""), body: source.slice(match[0].length) }
}

function unescapeDouble(value: string): string {
  return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, code: string) => {
    if (code.length === 5) return String.fromCharCode(parseInt(code.slice(1), 16))
    return { n: "\n", t: "\t", r: "\r", "0": "\0" }[code] ?? code
  })
}

function readQuoted(text: string, quote: '"' | "'"): string | undefined {
  let out = ""
  for (let i = 1; i < text.length; i++) {
    const char = text[i]
    if (quote === '"' && char === "\\") {
      out += char + (text[i + 1] ?? "")
      i++
    } else if (char === quote) {
      if (quote === "'" && text[i + 1] === "'") {
        out += "'"
        i++
      } else {
        return quote === '"' ? unescapeDouble(out) : out
      }
    } else {
      out += char
    }
  }
  return undefined
}

function dedent(lines: string[]): string[] {
  const indents = lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)![0].length)
  const strip = indents.length ? Math.min(...indents) : 0
  return lines.map((line) => line.slice(strip))
}

// Only the subset of YAML that skill frontmatter uses: top-level scalars, quoted strings and block scalars.
// Nested maps and lists (for example `metadata:`) are ignored.
function parseTopLevel(text: string): Frontmatter {
  const lines = text.split(/\r?\n/)
  const out: Frontmatter = {}
  for (let i = 0; i < lines.length; i++) {
    const match = /^([A-Za-z0-9_./-]+):(?:[ \t]+(.*))?$/.exec(lines[i])
    if (!match) continue
    const key = match[1]
    const raw = (match[2] ?? "").trim()
    const continuation: string[] = []
    let j = i + 1
    while (j < lines.length && (lines[j].trim() === "" || /^[ \t]/.test(lines[j]))) {
      continuation.push(lines[j])
      j++
    }
    while (continuation.length && continuation[continuation.length - 1].trim() === "") continuation.pop()
    i = j - 1

    if (!raw) continue
    if (/^[>|][+-]?\d*$/.test(raw)) {
      const body = dedent(continuation)
      out[key] = raw.startsWith("|")
        ? body.join("\n").trim()
        : body
            .join("\n")
            .split(/\n{2,}/)
            .map((paragraph) => paragraph.replace(/\n/g, " ").trim())
            .join("\n")
            .trim()
      continue
    }
    const joined = [raw, ...continuation.map((line) => line.trim())].join(" ").trim()
    if (raw.startsWith('"') || raw.startsWith("'")) {
      const value = readQuoted(joined, raw[0] as '"' | "'")
      if (value !== undefined) out[key] = value
      continue
    }
    out[key] = joined.replace(/\s+#.*$/, "").trim()
  }
  return out
}
