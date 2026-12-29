# Aruvi

Self-hosted bookmarking app for people and AI agents. It runs on Cloudflare: one Worker, with its library in one Durable Object. User docs are in `apps/docs/content/`.

## Layout

- `packages/core`: services (SQL, extraction, search, AI, jobs). Write features here; REST, MCP and the CLI are thin adapters.
- `packages/api`: HttpApi definition, domain schemas, URL helpers. Browser-safe.
- `apps/cli`: the `aruvi` command. It calls REST via `packages/api`, never `packages/core`. `pnpm --dir apps/cli build` bundles it into `dist`, the package npm gets.
- `apps/worker`: the server, configured by the root `wrangler.jsonc`. `src/server` is HTTP, MCP and Better Auth; the rest puts it on Cloudflare. One Durable Object holds the library and its SQLite, and a second, `Tabs`, the WebSockets of open tabs, so the library can sleep; files are in R2; Cloudflare serves the web build. Each day it copies the database to the bucket (`Backup.ts`), and a new library given a bucket with a copy starts from it. `src/server` runs once per address people use, so the library never knows an address: ask `Address` in the few places that build links or check sign-ins. `SETUP_PASSWORD` (see `.dev.vars.example`) proves the first account is the owner's; everyone else joins by invite link.
- `apps/web`: Effect UI app. Imports `packages/api`, never `packages/core`. The logo is `src/favicon.svg`; `pnpm --dir apps/web brand` redraws the icons and the docs' copies from it.
- `apps/extension`: the browser extension, one codebase for Chromium and Firefox (no Safari). Imports `packages/api`, never `packages/core`; signs in with the device flow as `aruvi-extension-*`. `pnpm --dir apps/extension build` writes `dist/chromium` and `dist/firefox`.
- `apps/docs`: Blume docs site. Cloudflare Workers Builds deploys it on every push to main, so never deploy it by hand. `pnpm --dir apps/docs screenshots` retakes its screenshots.
- `apps/e2e`: [e2e.com](https://e2e.com) suite (`tests/ui`, `tests/api`, `tests/cli`).
- `tooling/scripts`: development (`dev`, `seed`, `bench`) and deploys. `local.ts` is how everything starts an Aruvi on this machine.
- `skills/aruvi/SKILL.md`: the skill agents install with `npx skills add praveenjuge/aruvi`. `pnpm skill` writes it from `apps/worker/src/server/mcp/Skill.ts`; edit that, never the copy.

## Commands

Node 22.18 or newer and pnpm. Node runs the TypeScript files as they are, and Vite bundles the web app and the extension.

- `pnpm dev`: app on :4100 in Cloudflare's local runtime (setup password `local-setup-password`, library in `.data`), Effect UI devtools MCP on :4774 (`inspecting-web-ui` skill)
- `pnpm aruvi <command>`: the CLI from source
- `pnpm seed`: with dev running, makes a dev account (login in gitignored `.dev-account`) and a sample library
- `pnpm test`: every test but the end-to-end ones. `--project` picks one of `cli`, `scripts`, `core` (each test in its own Durable Object) and `worker` (the Worker as deployed: sign-in, addresses, headers, account deletion).
- `pnpm test:e2e`: run `pnpm exec e2e-web install chromium` in `apps/e2e` first. Set `E2E_TELEMETRY_DISABLED=1` when calling `e2e` directly.
- `pnpm typecheck` (CI also runs `typecheck:tsc`), `pnpm lint` (Effect diagnostics come from here), `pnpm unused` (files, exports and dependencies nothing uses; `tooling/scripts/test/leftovers.test.ts` finds unused texts and icons, and names of files that are gone)

## Releases

Release Please (`.github/workflows/release.yml`) keeps a release PR open with the next version and `CHANGELOG.md`. Merging it tags `vX.Y.Z`, runs CI, then publishes the `aruvi` command to npm as `aruvi-cli` and attaches the extension zips and `aruvi-source.tar.gz` to the GitHub release.

- `pnpm build` and then `pnpm run deploy` put Aruvi on Cloudflare; the deploy button fills in both, and shows the notes under `cloudflare` in `package.json`. A deploy uses the web build that is there, so build first. A button's copy holds the code it was made with. Cloudflare leaves our workflows out of copies, so Settings > Admin links to a GitHub page that adds `update.yml` (`packages/core/src/ops/UpdateWorkflow.ts`); `deploy.ts` tells the app the copy's repository and whether that file is there. Each day it picks a release (`tooling/scripts/releases.ts`) and commits `aruvi-release.json`, and `deploy.ts` fetches that release, checks it and lets it deploy itself. Copies never get newer versions of `update.yml`, `update.ts`, `releases.ts` or the fetching part of `deploy.ts`, so keep them small and never rename `aruvi-source.tar.gz`.
- Copies take a release after three days. Write a security fix as `fix(security): …`: copies take that release at once.
- Our own workflows run only in `praveenjuge/aruvi`; give every new job that guard.
- Write commits as Conventional Commits: `feat:` bumps the minor, `fix:` and `perf:` the patch, `feat!:` or a `BREAKING CHANGE:` footer is breaking (minor before 1.0). `chore:`, `docs:`, `test:`, `ci:` and `refactor:` stay out of the changelog. The text after the prefix is the changelog line, so write it for users.
- To release: `gh pr list --label "autorelease: pending"`, then `gh pr merge <number> --squash`. Never edit the version by hand.
- The one version lives in the root `package.json`; the extension reads it from there.

## Rules

- Pin `effect` and `@effect/*` to one exact version and upgrade them together with the full test suite. Keep other dependencies on their latest release, pinned.
- No telemetry.
- Library changes go through a service that records an undoable `activity` row.
- Every row has `user_id`; every query filters by it.
- Outside `apps/worker`, only `packages/core/src/Platform.ts` names Cloudflare. The rest uses Effect services. Scripts may use Node directly.
- Job handlers must be safe to run twice. Workers take jobs only while an alarm's shift lasts (`packages/core/src/jobs/Shift.ts`), so an idle library does nothing. Work that comes round on its own goes in `packages/core/src/jobs/Chores.ts`: an alarm runs them, because the library sleeps between requests.
- Better Auth's tables are written out in `migrations/auth.ts`; `apps/worker/test/auth.test.ts` fails when an upgrade wants more.
- Never edit a released migration in `packages/core/src/migrations`; add a new one.
- Page content sent to agents is untrusted.
- Copy is short, plain and warm. Web strings live in `apps/web/src/strings.ts`; CLI copy sits next to its commands.

## UI

A classy, minimal SaaS tool: white, true-neutral greys, one meadow green accent, high contrast. Tokens live in `apps/web/src/styles.css`; layout in `app.css`.

- Use tokens only: no raw hex, px font sizes or one-off spacing in components. The theme previews are the one exception.
- Colour: white main area, a faint `--bg-sunken` sidebar, hairline `--border`. Dark mode is near-black neutral. No shadows.
- Green (`--accent`) is for primary buttons, the selected nav item (soft tint, green icon), focus rings, links, switches, checks and selection. Nothing else.
- Text: `--text` for content, labels and nav. `--text-muted` only for metadata and hints. Icons stay muted. Keep text pairs at WCAG AA.
- Type: the system font, 13px base. Hierarchy comes from weight: titles semibold with slight negative tracking, not bigger sizes.
- Corners: 6px controls, 10px cards and panels.
- Hover is a faint neutral (`--bg-hover`). Cards and panels are white with a hairline border, not fills.
- Buttons: primary (solid green), secondary (white, hairline), quiet (borderless), danger (red text; solid red only in a confirm dialog). At most one primary per page or dialog.
- Inputs: white, hairline border that darkens on hover, 2px green focus ring.
- Lists: rows in a bordered card, split by hairlines. A selected grid card gets a 2px green ring; a selected row a soft green tint.
- Toasts: bottom centre, inverted pill (`--inverse-bg`).
- Empty states: small icon, short title, one hint line, and one action when there's an obvious next step.
- Density: compact rows and controls, generous page margins and section gaps.
- Changes that can be undone happen at once with an Undo toast; only irreversible ones ask first.
- Motion: 100–150ms colour and opacity transitions, nothing that bounces or slides far.
- Check every UI change in the browser, in light and dark, before calling it done.

## Effect

Before writing Effect code, read `node_modules/effect/AGENTS.md` completely, then search `node_modules/effect/src` as needed. Effect UI guides: `node_modules/effect/ai-docs/src/90_ui/` (unstable).
