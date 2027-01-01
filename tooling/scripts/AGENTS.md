# Deploys and updates

- `pnpm build` and then `pnpm run deploy` put Aruvi on Cloudflare. A deploy uses the web build that is there, so build first. The deploy button fills in both commands, and shows the notes under `cloudflare` in `package.json`.
- A copy made with the button holds the code it was made with. Cloudflare leaves our workflows out of it, so **Settings › System** links to a GitHub page that adds `update.yml` (`packages/core/src/ops/UpdateWorkflow.ts`).
- Each day `update.yml` picks a release (`releases.ts`) and commits `aruvi-release.json`. `deploy.ts` then fetches that release, checks it and lets it deploy itself. An update also brings that release's `tooling/scripts`.
- `update.yml` never changes in a copy. Keep it small. Copies look for `aruvi-source.tar.gz` by that name, so never rename it.
- Merging the release PR tags `vX.Y.Z`, runs CI, then publishes `aruvi-cli` to npm and attaches the extension zips and `aruvi-source.tar.gz` to the GitHub release.
- `local.ts` is how everything starts an Aruvi on this machine.
- `sample.ts` starts a throwaway Aruvi with the demo's library in it, for the apps' store pictures.
- A release that changed an app also runs all its tests and sends it to its store (`stores`). The repository's variables switch that on: `APP_STORE` is `on`, and `PLAY_TRACK` is `alpha` or `production`. `gh workflow run try-stores.yml -f store=app-store` (or `google-play`) builds and signs like a release and sends nothing; `app-store-state` says where Apple's review stands.
