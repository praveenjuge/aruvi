# The services

- Library changes go through a service that records an undoable `activity` row.
- A library is one person's whole database, so its rows never say whose they are. `Owner` knows, for file keys and shared links.
- Job handlers must be safe to run twice. Workers take jobs only while an alarm's shift lasts (`src/jobs/Shift.ts`), so an idle library does nothing.
- Work that comes round on its own goes in `src/jobs/Chores.ts`. An alarm runs it, because the library sleeps between requests.
- Never edit a released migration in `src/migrations`; add a new one, and list it in `tooling/scripts/test/migrations.test.ts`.
- A site that reads better through its own API has a file in `src/extract/sites`. `Site.ts` there has the shared parts; list a new one in `src/extract/Sites.ts` and test it in `test/Sites.test.ts`.
