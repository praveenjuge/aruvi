# The server

- `Accounts` is one Durable Object with everyone's sign-ins and the admin's settings. `Library` is one per person, with their library's SQLite. `Tabs` is one per person, with the WebSockets of open tabs, so a library can sleep.
- The Worker asks the accounts about each request (`VisitRoute.ts`), then hands it to that person's library with the answer in a header (`Visit.ts`). A library believes only that header, so the Worker must take it off anything from outside.
- In the accounts, every query about one person filters by their id.
- `src/server` runs once per address people use, so a library never knows an address. Ask `Address` in the few places that build links or check sign-ins.
- Files are in R2. Each day something changed, each database is copied to the bucket (`Backup.ts`), and a new one with a copy there starts from it.

## Signing in

- Nobody gets in without a link emailed to them. Creating an account and forgetting a password both send one, and the password is chosen behind it. Better Auth's own sign-up and admin plugin stay off.
- `openPaths` in `Auth.ts` lists the only Better Auth endpoints that answer. Add one only with a test in `test/exposure.test.ts`.
- Nothing may tell a stranger who has an account: not the answer, and not how long it takes.
- `ADMIN_EMAIL` says whose account is the admin's. The owner sets it and `EMAIL_FROM` in Cloudflare's dashboard. Never take them in Aruvi itself, or whoever comes first could be the admin.
- What only the admin may do goes behind `OnlyAdmin`, and what no agent or token may do behind `OnlyThemselves` (`packages/api/src/Authorization.ts`). An endpoint added after `.middleware()` isn't behind it. `isolation.test.ts` tries every endpoint as a stranger, a token and a member.
- Anyone else can create an account only while the admin has public registration on (`Registration.ts`).
- Better Auth's tables are written out in `migrations/auth.ts`; `test/auth.test.ts` fails when an upgrade wants more.
