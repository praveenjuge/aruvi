# Aruvi browser extension

Plain TypeScript with no dependencies. The build only takes the types out and writes a manifest for each browser, so the result reads like the source.

## Build

You need Node 22.18 or later, on any system. There is nothing to install.

```sh
node apps/extension/build.ts
```

The extension is in `apps/extension/dist/firefox` and `apps/extension/dist/chromium`.

## Check

`pnpm --dir apps/extension check` tries the Chromium build against a real Aruvi. It needs the whole repository and `pnpm install`.
