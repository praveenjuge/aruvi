import { isLoopback } from "@aruvi/api/urls"
import { Config, Context, Effect, Layer, Option, Redacted } from "effect"
import * as NodePath from "node:path"

/**
 * Install-time settings. These come from environment variables only; every
 * other setting lives in the admin page.
 */
export interface S3Config {
  readonly endpoint: string | undefined
  readonly region: string | undefined
  readonly bucket: string
  readonly accessKeyId: string
  readonly secretAccessKey: Redacted.Redacted<string>
}

/** Where agents reach Aruvi, and whether they can at all. */
export interface AgentUrls {
  /** OAuth needs HTTPS, or a loopback address while developing. */
  readonly enabled: boolean
  /** The MCP endpoint, which is also the OAuth resource agents ask for. */
  readonly mcpResource: string
  /** The REST API, a second OAuth resource the same tokens work for. */
  readonly apiResource: string
}

const agentUrls = (publicUrl: string): AgentUrls => {
  const url = new URL(publicUrl)
  return {
    enabled: url.protocol === "https:" || isLoopback(url.hostname),
    mcpResource: `${publicUrl}/mcp`,
    apiResource: `${publicUrl}/api/v1`
  }
}

/** The release this is, which the build sets; `dev` from source. */
export const version = Config.String("ARUVI_VERSION").pipe(Config.withDefault("dev"))

export class AppConfig extends Context.Service<AppConfig, {
  readonly port: number
  readonly dataDir: string
  readonly databasePath: string
  readonly filesDir: string
  /** The public URL as people and agents reach it, without a trailing slash. */
  readonly publicUrl: string
  readonly agents: AgentUrls
  /** True when `ARUVI_DISABLE_SIGNUP` forces sign-ups off. */
  readonly signupForcedOff: boolean
  readonly s3: S3Config | undefined
  readonly version: string
}>()("aruvi/AppConfig") {
  static readonly fromEnv = Effect.gen(function*() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4100))
    const dataDir = NodePath.resolve(yield* Config.String("ARUVI_DATA_DIR").pipe(Config.withDefault("./aruvi-data")))
    const publicUrl = yield* Config.URL("ARUVI_PUBLIC_URL").pipe(Config.option)
    const signupForcedOff = yield* Config.Boolean("ARUVI_DISABLE_SIGNUP").pipe(Config.withDefault(false))
    const bucket = yield* Config.String("ARUVI_S3_BUCKET").pipe(Config.option)
    const s3 = Option.isSome(bucket)
      ? {
        bucket: bucket.value,
        endpoint: Option.getOrUndefined(yield* Config.String("ARUVI_S3_ENDPOINT").pipe(Config.option)),
        region: Option.getOrUndefined(yield* Config.String("ARUVI_S3_REGION").pipe(Config.option)),
        accessKeyId: yield* Config.String("ARUVI_S3_ACCESS_KEY_ID"),
        secretAccessKey: yield* Config.Redacted("ARUVI_S3_SECRET_ACCESS_KEY")
      }
      : undefined
    const url = Option.match(publicUrl, {
      onNone: () => `http://localhost:${port}`,
      onSome: (url) => url.origin + url.pathname.replace(/\/+$/, "")
    })
    return AppConfig.of({
      port,
      dataDir,
      databasePath: NodePath.join(dataDir, "aruvi.db"),
      filesDir: NodePath.join(dataDir, "files"),
      publicUrl: url,
      agents: agentUrls(url),
      signupForcedOff,
      s3,
      version: yield* version
    })
  })

  static readonly layer = Layer.effect(AppConfig, AppConfig.fromEnv)

  /** A config for tests, rooted in a throwaway directory. */
  static readonly layerTest = (dataDir: string, overrides: Partial<AppConfig["Service"]> = {}) => {
    const publicUrl = overrides.publicUrl ?? "http://localhost:4100"
    return Layer.succeed(
      AppConfig,
      AppConfig.of({
        port: 0,
        dataDir,
        databasePath: ":memory:",
        filesDir: NodePath.join(dataDir, "files"),
        publicUrl,
        agents: agentUrls(publicUrl),
        signupForcedOff: false,
        s3: undefined,
        version: "test",
        ...overrides
      })
    )
  }
}
