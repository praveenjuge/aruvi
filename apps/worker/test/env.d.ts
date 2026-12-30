declare namespace Cloudflare {
  interface Env extends Omit<import("../src/index.ts").Env, "ACCOUNTS" | "LIBRARIES"> {
    readonly ACCOUNTS: DurableObjectNamespace<import("../src/index.ts").Accounts>
    readonly LIBRARIES: DurableObjectNamespace<import("../src/index.ts").Library>
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/index.ts")
  }
}
