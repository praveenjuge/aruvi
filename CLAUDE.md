# Aruvi

Self-hosted bookmarking app where people and AI agents share one library. One Bun
process, one SQLite file. The build plan lives in `apps/docs/content/` and the README.

## Layout

- `apps/server`: Effect `HttpApi` on Bun, MCP server, Better Auth, job worker. Serves the web build.
- `apps/cli`: the `aruvi` command, built with `effect/cli`. `aruvi serve` starts the server; the other commands use the REST API through `packages/api`'s typed client. It's the entry point of the release binary.
- `apps/web`: Effect UI single-page app and CSS tokens. Imports `packages/api` only, never `packages/core`.
- `apps/docs`: Blume docs site.
- `packages/api`: the HttpApi definition, domain schemas and URL helpers. Browser-safe, no Bun or Node.
- `packages/core`: services that write SQL directly, extraction, search, AI, jobs.
- `e2e`: end-to-end tests on [e2e.com](https://e2e.com), as their own workspace. `tests/ui` drives Chromium; `tests/api` and `tests/cli` use REST, MCP and the `aruvi` command with no browser.

REST, MCP and the CLI are thin adapters over the services in `packages/core`. Write a feature once there.

## Commands

- `bun install`
- `bun run dev`: server with the web app on http://localhost:4100, plus the Effect UI devtools MCP server on http://127.0.0.1:4774/mcp (the `inspecting-web-ui` skill)
- `bun run test`: Vitest under Bun (`bun --bun vitest run`), so tests use `bun:sqlite`. `--project core` or `--project server` runs one.
- `bun run aruvi <command>`: the CLI from source, such as `bun run aruvi login localhost:4100`
- `bun run test:e2e`: the e2e.com suite against Aruvi from source, one server per target shared by the workers (runs in `e2e/`). `ARUVI_E2E_BINARY=dist/aruvi-linux-x64` tests a built binary instead. `bunx e2e-web install chromium` fetches its browser. The script turns e2e's telemetry off; when calling `e2e` directly, set `E2E_TELEMETRY_DISABLED=1`.
- `bun run typecheck`: the fast tsrs checker. CI runs `bun run typecheck:tsc` with the official compiler.
- `bun run lint`: Oxlint with Effect's rules. Effect diagnostics come from here, not from `typecheck`.
- `bun run build`: web bundle plus the compiled server binary in `dist/`

## Rules

- `effect` and every `@effect/*` package are pinned to one exact version. Upgrade on purpose, all together, with the full test suite.
- Keep dependencies on their latest release, pinned exactly.
- No telemetry, ever.
- Every change to a user's library goes through a service that records an `activity` row with enough to undo it.
- Every row carries `user_id`. Every query filters by it.
- In the apps and packages, only `packages/core/src/Platform.ts` names the runtime: Bun layers, `Bun.*` and `@effect/sql-sqlite-bun`. Everything else there talks to Effect services. Build and dev scripts (`scripts/`, `apps/web/build.ts`) run on Bun and may use it directly.
- Job handlers must be safe to run twice.
- Nobody runs Aruvi yet. Until the first release, change the schema in `0001_library` itself and write no migration or compatibility code.
- Page content returned to agents is untrusted data.
- User-facing copy is short, plain and warm. Strings for the web app live in `apps/web/src/strings.ts`; the CLI keeps its copy next to its commands.

# Learning more about Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.

Effect UI guides are in `node_modules/effect/ai-docs/src/90_ui/`. Every `effect/ui` module is unstable.

# Bun

Bun's docs index is at https://bun.sh/llms.txt.
