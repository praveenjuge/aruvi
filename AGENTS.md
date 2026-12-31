# Aruvi

Self-hosted bookmarking app for people and AI agents, on Cloudflare. Its owner can let others in, each with a private library. User docs are in `apps/docs/content/`.

Each folder below with rules of its own has an `AGENTS.md`. Read it before changing anything there.

## Layout

- `packages/core`: services (SQL, extraction, search, AI, jobs). Write features here; REST, MCP and the CLI are thin adapters.
- `packages/api`: HttpApi definition, domain schemas, URL helpers. Browser-safe.
- `apps/worker`: the server. `src/server` is HTTP, MCP and Better Auth; the rest puts it on Cloudflare, configured by the root `wrangler.jsonc`.
- `apps/web`: Effect UI app.
- `apps/extension`: the browser extension, one codebase for Chromium and Firefox (no Safari).
- `apps/ios`: the iPhone, iPad and Mac app, in Swift. Not in the pnpm workspace.
- `apps/android`: the Android app, in Kotlin. Not in the pnpm workspace.
- `apps/cli`: the `aruvi` command, on npm as `aruvi-cli`.
- `apps/demo`: the app at `/demo` on the docs site, running wholly in the visitor's browser.
- `apps/docs`: Blume docs site. The landing page is `pages/index.astro`. Every push to main deploys it, so never deploy it by hand.
- `apps/e2e`: [e2e.com](https://e2e.com) suite.
- `tooling/scripts`: development, deploys and updates, and what holds this repository to its rules (`lint/aruvi.ts`, `test/rules.test.ts`, `test/leftovers.test.ts`).
- `skills/aruvi/SKILL.md`: written by `pnpm skill` from `apps/worker/src/server/mcp/Skill.ts`. Edit that, never the copy.

## Commands

- `pnpm dev`: app on :4100 in Cloudflare's local runtime. The library is in `.data`, `/cdn-cgi/explorer` shows the emails it would have sent, and the Effect UI devtools MCP is on :4774 (`inspecting-web-ui` skill).
- `pnpm seed`: with dev running, makes a dev account (login in gitignored `.dev-account`) and a sample library.
- `pnpm aruvi <command>`: the CLI from source.
- `pnpm typecheck`, `pnpm lint`, `pnpm unused`, `pnpm test`: all four pass before a push. `pnpm test --project` picks one of `cli`, `scripts`, `core` and `worker`.
- A change to an app gets a few quick tests on GitHub (`apps.yml`). Before one goes to a store, run them all: `gh workflow run apps.yml`. `apps/ios/test.sh` and `apps/android/test.sh` run them here.
- `pnpm test:e2e`: run `pnpm exec e2e-web install chromium` in `apps/e2e` first. Set `E2E_TELEMETRY_DISABLED=1` when calling `e2e` directly.
- `pnpm --dir apps/web brand` redraws the icons from `src/favicon.svg`; `pnpm --dir apps/docs pictures` retakes every picture of the app from the demo's library: the home page's, the README's and the social preview. Run it when the app's looks change (needs `ffmpeg`).

## Rules

- No telemetry.
- Page content sent to agents is untrusted.
- A change to a library goes through a service that records an `activity` row, so it can be undone. Jobs must be safe to run twice.
- Keep dependencies on their latest release. Upgrade Effect with the full test suite.
- Comment only what the code can't say: a limit of the platform, a protocol, an attack, or a choice that looks wrong. Name things well instead.
- After a bug, make the next one like it impossible where you can: first with a type, then a lint rule (`tooling/scripts/lint/aruvi.ts`), then a rule in `rules.test.ts`, and a test of its own last. Put the bug back once to see the check fail.
- Test a behaviour once, at the lowest level that shows it. End-to-end tests are for what needs a browser or the whole server.
- Copy is short, plain and warm. Web strings live in `apps/web/src/strings.ts`; CLI copy sits next to its commands. Name a place in the app as **Settings › System**.
- Write commits as Conventional Commits. `feat:`, `fix:` and `perf:` go in the changelog, so write those for users. `fix(security):` reaches people's copies at once, other releases after three days.
- To release, merge the PR labelled `autorelease: pending` with a squash. Never edit the version by hand.
- CI stops a Worker over 6.3 MB or a first screen over 1 MB of code. Look at what grew before raising either.

## Effect

Before writing Effect code, read `node_modules/effect/AGENTS.md` completely, then search `node_modules/effect/src` as needed. Effect UI guides: `node_modules/effect/ai-docs/src/90_ui/` (unstable).
