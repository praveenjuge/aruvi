import { describe, expect, it } from "@effect/vitest"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { packagedSkill } from "../../../apps/worker/src/server/mcp/Skill.ts"

describe("the packaged skill", () => {
  it("matches the MCP server's skill; run `bun run skill` after changing it", () => {
    const file = NodePath.resolve(import.meta.dirname, "../../../skills/aruvi/SKILL.md")
    expect(NodeFs.readFileSync(file, "utf8")).toBe(packagedSkill)
  })
})
