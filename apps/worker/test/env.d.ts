declare namespace Cloudflare {
  interface Env extends Omit<import("../src/index.ts").Env, "ARUVI"> {
    readonly ARUVI: DurableObjectNamespace<import("../src/index.ts").Aruvi>
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/index.ts")
  }
}
