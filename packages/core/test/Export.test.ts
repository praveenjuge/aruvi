import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { safeName } from "../src/export/Export.ts"

describe("export file names", () => {
  // Titles become file names in the Markdown export, so any title must give a name every file system accepts.
  const piece = Schema.Union([Schema.Literals([".", " ", "..", "con", "a", "é", "\u0000", "/", ":", "😀"]), Schema.String])

  it.prop("are safe on every file system, whatever the title", [Schema.Array(piece).check(Schema.isMaxLength(120))], ([pieces]) => {
    const name = safeName(pieces.join(""))
    expect(name.length).toBeGreaterThan(0)
    expect(name.length).toBeLessThanOrEqual(80)
    expect(name.isWellFormed()).toBe(true)
    // oxlint-disable-next-line no-control-regex -- control characters are what this checks for
    expect(name).not.toMatch(/[\u0000-\u001f\u007f<>:"/\\|?*]/)
    expect(name).not.toMatch(/^[\s.]|[\s.]$/)
    expect(name).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)$/i)
    expect(safeName(name)).toBe(name)
  })
})
