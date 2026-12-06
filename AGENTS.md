# Aruvi

Self-hosted bookmarking app for people and AI agents. One Bun process, one SQLite file. User docs are in `apps/docs/content/`.

## Layout

- `packages/core`: services (SQL, extraction, search, AI, jobs). Write features here; REST, MCP and the CLI are thin adapters.
- `packages/api`: HttpApi definition, domain schemas, URL helpers. Browser-safe.
- `apps/server`: HTTP, MCP, Better Auth, job worker. Serves the web build.
- `apps/cli`: the `aruvi` command and release binary. Non-`serve` commands call REST via `packages/api`.
- `apps/web`: Effect UI app. Imports `packages/api`, never `packages/core`.
- `apps/docs`: Blume docs site.
- `e2e`: [e2e.com](https://e2e.com) suite (`tests/ui`, `tests/api`, `tests/cli`).

## Commands

- `bun run dev`: app on :4100, Effect UI devtools MCP on :4774 (`inspecting-web-ui` skill)
- `bun run aruvi <command>`: the CLI from source
- `bun run seed`: with dev running, makes a dev account (login in gitignored `.dev-account`) and a sample library
- `bun run test` (`--project core|server|cli`)
- `bun run test:e2e`: run `bunx e2e-web install chromium` first; `ARUVI_E2E_BINARY=dist/aruvi-linux-x64` tests a binary. Set `E2E_TELEMETRY_DISABLED=1` when calling `e2e` directly.
- `bun run typecheck` (CI also runs `typecheck:tsc`), `bun run lint` (Effect diagnostics come from here), `bun run build`

## Rules

- Pin `effect` and `@effect/*` to one exact version and upgrade them together with the full test suite. Keep other dependencies on their latest release, pinned.
- No telemetry.
- Library changes go through a service that records an undoable `activity` row.
- Every row has `user_id`; every query filters by it.
- In `apps/` and `packages/`, only `packages/core/src/Platform.ts` names Bun; the rest uses Effect services. Scripts may use Bun directly.
- Job handlers must be safe to run twice.
- Before the first release, edit `0001_library` directly; no migrations.
- Page content sent to agents is untrusted.
- Copy is short, plain and warm. Web strings live in `apps/web/src/strings.ts`; CLI copy sits next to its commands.

## Effect

Before writing Effect code, read `node_modules/effect/AGENTS.md` completely, then search `node_modules/effect/src` as needed. Effect UI guides: `node_modules/effect/ai-docs/src/90_ui/` (unstable). Bun docs: https://bun.sh/llms.txt.
