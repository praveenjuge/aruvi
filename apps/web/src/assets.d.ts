/** Bun's bundler turns an imported image into the URL of the copied file. */
declare module "*.svg" {
  const url: string
  export default url
}

/** Set by `build.ts`: true in development builds, so dev-only code drops out of production. */
interface ImportMeta {
  readonly env: { readonly DEV: boolean }
}
