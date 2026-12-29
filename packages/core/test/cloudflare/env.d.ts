declare namespace Cloudflare {
  interface Env {
    readonly TEST_OBJECT: DurableObjectNamespace<import("./worker.ts").TestObject>
  }
}
