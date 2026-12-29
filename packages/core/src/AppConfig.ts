import { Context, Layer, Redacted } from "effect"

/** What's settled when Aruvi is deployed. Every other setting lives in the admin page. */
export class AppConfig extends Context.Service<AppConfig, {
  /** Asked for at the first sign-up. Empty when the owner forgot to set one. */
  readonly setupPassword: Redacted.Redacted<string>
  readonly version: string
}>()("aruvi/AppConfig") {
  static readonly layerTest = (overrides: Partial<AppConfig["Service"]> = {}) =>
    Layer.succeed(AppConfig, AppConfig.of({ setupPassword: Redacted.make(""), version: "test", ...overrides }))
}
