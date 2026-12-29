/**
 * The one module that picks Aruvi's runtime. Everything else talks to Effect
 * services. `#platform` in package.json is `platform/Cloudflare.ts` in a
 * Worker and `platform/Bun.ts` everywhere else.
 */
export * from "#platform"
