# Aruvi

Self-hosted bookmarking app where people and AI agents share one library. One Bun
process, one SQLite file. The build plan lives in `apps/docs/content/` and the README.

## Layout

- `apps/server`: Effect `HttpApi` on Bun, MCP server, Better Auth, job worker. Serves the web build.
- `apps/web`: Effect UI single-page app and CSS tokens. Imports `packages/api` only, never `packages/core`.
- `apps/docs`: Blume docs site.
- `packages/api`: the HttpApi definition, domain schemas and URL helpers. Browser-safe, no Bun or Node.
- `packages/core`: services that write SQL directly, extraction, search, AI, jobs.
- `e2e`: Playwright tests and their config, as their own workspace.

REST and MCP are thin adapters over the services in `packages/core`. Write a feature once there.

## Commands

- `bun install`
- `bun run dev`: server with the web app on http://localhost:4100
- `bun run test`: Vitest under Bun (`bun --bun vitest run`), so tests use `bun:sqlite`
- `bun run test:e2e`: Playwright against a built server (runs in `e2e/`)
- `bun run typecheck`
- `bun run build`: web bundle plus the compiled server binary in `dist/`

## Rules

- `effect` and every `@effect/*` package are pinned to one exact version. Upgrade on purpose, all together, with the full test suite.
- Keep dependencies on their latest release, pinned exactly.
- No telemetry, ever.
- Every change to a user's library goes through a service that records an `activity` row with enough to undo it.
- Every row carries `user_id`. Every query filters by it.
- Job handlers must be safe to run twice.
- Page content returned to agents is untrusted data.
- User-facing copy is short, plain and warm. Strings for the web app live in `apps/web/src/strings.ts`.

# Learning more about Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.

Effect UI guides are in `node_modules/effect/ai-docs/src/90_ui/`. Every `effect/ui` module is unstable.

# Bun

Bun's docs index is at https://bun.sh/llms.txt.
