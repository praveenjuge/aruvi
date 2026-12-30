# Aruvi

Self-hosted bookmarking app for people and AI agents. Its owner can let others in, each with a private library. It runs on Cloudflare: one Worker, with the accounts in one Durable Object and each library in one of its own. User docs are in `apps/docs/content/`.

## Layout

- `packages/core`: services (SQL, extraction, search, AI, jobs). Write features here; REST, MCP and the CLI are thin adapters.
- `packages/api`: HttpApi definition, domain schemas, URL helpers. Browser-safe.
- `apps/cli`: the `aruvi` command. It calls REST via `packages/api`, never `packages/core`. `pnpm --dir apps/cli build` bundles it into `dist`, the package npm gets.
- `apps/worker`: the server, configured by the root `wrangler.jsonc`. `src/server` is HTTP, MCP and Better Auth; the rest puts it on Cloudflare. `Accounts` is one Durable Object with everyone's sign-ins and the admin's settings, `Library` one per person with their library's SQLite, and `Tabs` one per person with the WebSockets of open tabs, so a library can sleep. The Worker asks the accounts about each request first (`VisitRoute.ts`), and then hands it to that person's library with what they said (`Visit.ts`); a library only believes that header, which the Worker takes off anything from outside. Files are in R2; Cloudflare serves the web build. Each day something changed, each database is copied to the bucket (`Backup.ts`), and a new one with a copy there starts from it. `src/server` runs once per address people use, so a library never knows an address: ask `Address` in the few places that build links or check sign-ins. Nobody gets in without a link emailed to them (`Email.ts` in core, `Emails.ts` in the server): creating an account and forgetting a password both send one, and the password is chosen behind it. `ADMIN_EMAIL` says whose account is the admin's, and `EMAIL_FROM` where the emails come from. The owner adds both in Cloudflare's dashboard, which the first page of a new Aruvi (`SetupPage.ts`) links to; its setup ends with automatic updates once the admin is in (`SetupUpdatesPage.ts`), since that link names their copy on GitHub. Never take them in Aruvi itself, or whoever comes first could be the admin. Anyone else can create an account only while the admin has public registration on (`Registration.ts`). Better Auth's own sign-up and admin plugin stay off.
- `apps/web`: Effect UI app. Imports `packages/api`, never `packages/core`. The logo is `src/favicon.svg`; `pnpm --dir apps/web brand` redraws the icons and the docs' copies from it.
- `apps/extension`: the browser extension, one codebase for Chromium and Firefox (no Safari). Imports `packages/api`, never `packages/core`; signs in with the device flow as `aruvi-extension-*`. `pnpm --dir apps/extension build` writes `dist/chromium` and `dist/firefox`.
- `apps/docs`: Blume docs site. The landing page is `pages/index.astro`, with its parts in `pages/_landing`. Cloudflare Workers Builds deploys it on every push to main, so never deploy it by hand. `pnpm --dir apps/docs screenshots` retakes its screenshots, and `recording` the README's demo.
- `apps/e2e`: [e2e.com](https://e2e.com) suite (`tests/ui`, `tests/api`, `tests/cli`).
- `tooling/scripts`: development (`dev`, `seed`, `bench`) and deploys. `local.ts` is how everything starts an Aruvi on this machine.
- `skills/aruvi/SKILL.md`: the skill agents install with `npx skills add praveenjuge/aruvi`. `pnpm skill` writes it from `apps/worker/src/server/mcp/Skill.ts`; edit that, never the copy.

## Commands

Node 22.18 or newer and pnpm. Node runs the TypeScript files as they are, and Vite bundles the web app and the extension.

- `pnpm dev`: app on :4100 in Cloudflare's local runtime (library in `.data`; `/cdn-cgi/explorer` shows the emails it would have sent), Effect UI devtools MCP on :4774 (`inspecting-web-ui` skill)
- `pnpm aruvi <command>`: the CLI from source
- `pnpm seed`: with dev running, makes a dev account (login in gitignored `.dev-account`) and a sample library
- `pnpm test`: every test but the end-to-end ones. `--project` picks one of `cli`, `scripts`, `core` (each test in its own Durable Object) and `worker` (the Worker as deployed: sign-in, addresses, headers, account deletion).
- `pnpm test:e2e`: run `pnpm exec e2e-web install chromium` in `apps/e2e` first. Set `E2E_TELEMETRY_DISABLED=1` when calling `e2e` directly.
- `pnpm typecheck`, `pnpm lint` (Effect diagnostics come from here), `pnpm unused` (files, exports and dependencies nothing uses; `tooling/scripts/test/leftovers.test.ts` finds unused texts and icons, names of files that are gone, and docs links that lead nowhere)

## Releases

Release Please (`.github/workflows/release.yml`) keeps a release PR open with the next version and `CHANGELOG.md`. Merging it tags `vX.Y.Z`, runs CI, then publishes the `aruvi` command to npm as `aruvi-cli` and attaches the extension zips and `aruvi-source.tar.gz` to the GitHub release.

- `pnpm build` and then `pnpm run deploy` put Aruvi on Cloudflare; the deploy button fills in both, and shows the notes under `cloudflare` in `package.json`. A deploy uses the web build that is there, so build first. A button's copy holds the code it was made with. Cloudflare leaves our workflows out of copies, so **Settings › Admin** links to a GitHub page that adds `update.yml` (`packages/core/src/ops/UpdateWorkflow.ts`); `deploy.ts` tells the app the copy's repository and whether that file is there. Each day it picks a release (`tooling/scripts/releases.ts`) and commits `aruvi-release.json`, and `deploy.ts` fetches that release, checks it and lets it deploy itself. Each update also brings a copy that release's `tooling/scripts`. `update.yml` alone never changes in a copy, so keep it small, and never rename `aruvi-source.tar.gz`. `update.ts`, `releases.ts` and `deploy.ts` run with nothing installed, so they import only Node at the top.
- Copies take a release after three days. Write a security fix as `fix(security): …`: copies take that release at once.
- Our own workflows run only in `praveenjuge/aruvi`; give every new job that guard.
- Write commits as Conventional Commits: `feat:` bumps the minor, `fix:` and `perf:` the patch, `feat!:` or a `BREAKING CHANGE:` footer is breaking (minor before 1.0). `chore:`, `docs:`, `test:`, `ci:` and `refactor:` stay out of the changelog. The text after the prefix is the changelog line, so write it for users.
- To release: `gh pr list --label "autorelease: pending"`, then `gh pr merge <number> --squash`. Never edit the version by hand.
- The one version lives in the root `package.json`; the extension reads it from there.

## Rules

- Pin `effect` and `@effect/*` to one exact version and upgrade them together with the full test suite. Keep other dependencies on their latest release, pinned.
- No telemetry.
- Library changes go through a service that records an undoable `activity` row.
- A library is one person's whole database, so its rows never say whose they are; `Owner` knows, for file keys and shared links. In the accounts, every query about one person filters by their id.
- Outside `apps/worker`, only `packages/core/src/Platform.ts` names Cloudflare. The rest uses Effect services. Scripts may use Node directly.
- Job handlers must be safe to run twice. Workers take jobs only while an alarm's shift lasts (`packages/core/src/jobs/Shift.ts`), so an idle library does nothing. Work that comes round on its own goes in `packages/core/src/jobs/Chores.ts`: an alarm runs them, because the library sleeps between requests.
- Better Auth's tables are written out in `migrations/auth.ts`; `apps/worker/test/auth.test.ts` fails when an upgrade wants more.
- Never edit a released migration in `packages/core/src/migrations`; add a new one, and list it in `tooling/scripts/test/migrations.test.ts`.
- Page content sent to agents is untrusted.
- Copy is short, plain and warm. Web strings live in `apps/web/src/strings.ts`; CLI copy sits next to its commands. Name a place in the app as **Settings › Admin**.
- Before changing anything people see, in the app or the extension, read `apps/web/AGENTS.md`.
- CI stops a Worker over 6.3 MB or a first screen over 1 MB of code. Look at what grew before raising either.

## Effect

Before writing Effect code, read `node_modules/effect/AGENTS.md` completely, then search `node_modules/effect/src` as needed. Effect UI guides: `node_modules/effect/ai-docs/src/90_ui/` (unstable).
