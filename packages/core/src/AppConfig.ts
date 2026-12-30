import { Context, Layer } from "effect"

/** What's settled when Aruvi is deployed. Every other setting lives in the admin page. */
export class AppConfig extends Context.Service<AppConfig, {
  readonly version: string
}>()("aruvi/AppConfig") {
  static readonly layerTest = (overrides: Partial<AppConfig["Service"]> = {}) =>
    Layer.succeed(AppConfig, AppConfig.of({ version: "test", ...overrides }))
}
