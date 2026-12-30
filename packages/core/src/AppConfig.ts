import { Context, Layer } from "effect"

export class AppConfig extends Context.Service<AppConfig, {
  readonly version: string
}>()("aruvi/AppConfig") {
  static readonly layerTest = (overrides: Partial<AppConfig["Service"]> = {}) =>
    Layer.succeed(AppConfig, AppConfig.of({ version: "test", ...overrides }))
}
