import { expect, it } from "@effect/vitest"
import { packagedSkill } from "../../../apps/worker/src/server/mcp/Skill.ts"

/** `pnpm skill` runs this with `--update`, which writes the file. */
it("matches the MCP server's skill; run `pnpm skill` after changing it", () =>
  expect(packagedSkill).toMatchFileSnapshot("../../../skills/aruvi/SKILL.md"))
