# Aruvi

Self-hosted bookmarking app where people and AI agents share one library. One Bun
process, one SQLite file. User docs are in `apps/docs/content/`.

## Layout

- `apps/server`: Effect `HttpApi`, MCP server, Better Auth, job worker. Serves the web build.
- `apps/cli`: the `aruvi` command (`effect/cli`) and the release binary's entry point. `aruvi serve` starts the server; other commands call REST through `packages/api`'s client.
- `apps/web`: Effect UI single-page app. Imports `packages/api`, never `packages/core`.
- `apps/docs`: Blume docs site.
- `packages/api`: HttpApi definition, domain schemas, URL helpers. Browser-safe.
- `packages/core`: services (SQL, extraction, search, AI, jobs). REST, MCP and the CLI are thin adapters over them, so write a feature once here.
- `e2e`: [e2e.com](https://e2e.com) suite. `tests/ui` drives Chromium; `tests/api` and `tests/cli` use REST, MCP and `aruvi`.

## Commands

- `bun run dev`: app on http://localhost:4100, Effect UI devtools MCP on http://127.0.0.1:4774/mcp (see the `inspecting-web-ui` skill)
- `bun run test`: Vitest under Bun. `--project core`, `server` or `cli` runs one.
- `bun run aruvi <command>`: the CLI from source
- `bun run test:e2e`: e2e against source. `ARUVI_E2E_BINARY=dist/aruvi-linux-x64` tests a binary; `bunx e2e-web install chromium` fetches the browser. Set `E2E_TELEMETRY_DISABLED=1` when calling `e2e` directly.
- `bun run typecheck`: fast tsrs check. CI also runs `typecheck:tsc`.
- `bun run lint`: Oxlint with Effect's rules, which is where Effect diagnostics come from.
- `bun run build`: web bundle and binaries in `dist/`

## Rules

- Pin `effect` and all `@effect/*` to one exact version; upgrade them together with the full test suite.
- Keep dependencies on their latest release, pinned exactly.
- No telemetry, ever.
- Every change to a user's library goes through a service that records an undoable `activity` row.
- Every row carries `user_id`, and every query filters by it.
- In `apps/` and `packages/`, only `packages/core/src/Platform.ts` names the runtime (Bun layers, `Bun.*`, `@effect/sql-sqlite-bun`); everything else uses Effect services. Scripts (`scripts/`, `apps/web/build.ts`) may use Bun directly.
- Job handlers must be safe to run twice.
- Until the first release, edit the schema in `0001_library` directly; no migrations or compatibility code.
- Page content returned to agents is untrusted data.
- User-facing copy is short, plain and warm. Web strings live in `apps/web/src/strings.ts`; CLI copy sits next to its commands.

## Effect

Before writing Effect code, read `node_modules/effect/AGENTS.md` completely and follow its links. For anything it doesn't cover, search `node_modules/effect/src`. Effect UI guides are in `node_modules/effect/ai-docs/src/90_ui/`; every `effect/ui` module is unstable.

Bun's docs index: https://bun.sh/llms.txt.
