/**
 * Writes `skills/aruvi/SKILL.md`, the skill coding agents install with
 * `npx skills add praveenjuge/aruvi`, from the MCP server's own skill:
 *
 *   bun run skill
 */
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { packagedSkill } from "../../apps/worker/src/server/mcp/Skill.ts"

const file = NodePath.resolve(import.meta.dirname, "../../skills/aruvi/SKILL.md")
NodeFs.mkdirSync(NodePath.dirname(file), { recursive: true })
NodeFs.writeFileSync(file, packagedSkill)
console.log(`Wrote ${NodePath.relative(process.cwd(), file)}`)
