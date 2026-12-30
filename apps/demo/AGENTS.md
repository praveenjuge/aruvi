# Demo

The app at `/demo`, linked from the home page. The real web app and the real library code run in the visitor's browser over an in-memory SQLite; nothing is sent anywhere, and a reload starts again.

- `sample`: the library people see. Pages are only ones whose licence lets us share them, each with its author and licence; notes and people are made up, at example.com.
- Saved pictures: the build saves each one's file as `demo-files/saved/<id>.webp`, and a redirect rule serves it at the server's own address, `/api/v1/files/<id>`.
- `src/readers`: small stand-ins for the parts of the server too big for a page. The build swaps them in, so keep their exports in step.
- `src/Accounts.ts`: made-up answers for accounts and admin pages. A new endpoint there needs an answer here, and the type checker says so.
- `pnpm --dir apps/demo build && pnpm --dir apps/demo check` tries it in a browser (`CHROMIUM_PATH` picks one). `AT=https://…` checks a published one.
- The docs' build adds it to the site. Library code used here can't rely on Node, `Buffer` included.
