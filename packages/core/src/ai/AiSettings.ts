import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  AiJobs,
  type AiSetup,
  type AiSetupInput,
  ChatProvider,
  defaultAiJobs,
  EmbeddingProvider
} from "@aruvi/api/domain/AiSettings"
import { Secrets } from "../Secrets.ts"
import { WorkersAi, workersAiSetup } from "./WorkersAi.ts"

const StoredEmbedding = Schema.Struct({
  provider: EmbeddingProvider,
  baseUrl: Schema.NullOr(Schema.String),
  model: Schema.String,
  dimensions: Schema.Finite,
  apiKey: Schema.NullOr(Schema.String)
})

/** An AI setup as stored: keys encrypted with the install secret. */
const StoredSetup = Schema.Struct({
  provider: ChatProvider,
  baseUrl: Schema.NullOr(Schema.String),
  chatModel: Schema.String,
  apiKey: Schema.NullOr(Schema.String),
  embedding: Schema.NullOr(StoredEmbedding)
})
type StoredSetup = typeof StoredSetup.Type

/** A setup ready to use, with plain keys. Never leaves the server. */
export interface ResolvedAi {
  readonly provider: StoredSetup["provider"]
  readonly baseUrl: string | null
  readonly chatModel: string
  readonly apiKey: string | null
  readonly embedding: {
    readonly provider: (typeof StoredEmbedding.Type)["provider"]
    readonly baseUrl: string | null
    readonly model: string
    readonly dimensions: number
    readonly apiKey: string | null
  } | null
  readonly jobs: AiJobs
}

/** The plain setup an input describes, keeping stored keys the input leaves out. */
export interface PlainSetup {
  readonly provider: StoredSetup["provider"]
  readonly baseUrl: string | null
  readonly chatModel: string
  readonly apiKey: string | null
  readonly embedding: {
    readonly provider: (typeof StoredEmbedding.Type)["provider"]
    readonly baseUrl: string | null
    readonly model: string
    readonly apiKey: string | null
  } | null
}

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(StoredSetup))
const decodeJobs = Schema.decodeUnknownOption(Schema.fromJsonString(AiJobs))

const clean = (value: string | null | undefined) => {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === "" ? null : trimmed
}

export class AiSettings extends Context.Service<AiSettings, {
  /** The install's AI setup as people see it, keys hidden. */
  readonly setup: Effect.Effect<AiSetup | null>
  readonly jobs: Effect.Effect<AiJobs>
  readonly setJobs: (jobs: Partial<AiJobs>) => Effect.Effect<AiJobs>
  /** Merges an input with the stored keys, so a form needn't resend them. */
  readonly plan: (input: AiSetupInput) => Effect.Effect<PlainSetup>
  readonly save: (setup: PlainSetup, dimensions: number | null) => Effect.Effect<void>
  readonly clear: Effect.Effect<void>
  /** Switches Cloudflare's own AI on or off. It's on until someone switches it off. */
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
  /** The setup AI work uses, with plain keys, or nothing when AI isn't set up. */
  readonly resolved: Effect.Effect<ResolvedAi | undefined>
}>()("aruvi/AiSettings") {
  static readonly layer = Layer.effect(
    AiSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const secrets = yield* Secrets
      const builtIn = (yield* WorkersAi) !== undefined
      const seal = (value: string | null) => value === null ? Effect.succeed(null) : secrets.seal(value)
      const open = (value: string | null) =>
        value === null ? Effect.succeed(null) : Effect.map(secrets.open(value), (opened) => opened ?? null)

      const readStored = sql<{ value: string }>`SELECT value FROM instance_settings WHERE key = 'ai'`.pipe(
          Effect.map(([row]) => row === undefined ? undefined : decodeStored(row.value)),
          Effect.map((option) => option === undefined || option._tag === "None" ? null : option.value),
          Effect.orDie
        )

      const toSetup = (stored: StoredSetup | null): AiSetup | null =>
        stored === null
          ? null
          : {
            provider: stored.provider,
            baseUrl: stored.baseUrl,
            chatModel: stored.chatModel,
            hasApiKey: stored.apiKey !== null,
            embedding: stored.embedding === null
              ? null
              : {
                provider: stored.embedding.provider,
                baseUrl: stored.embedding.baseUrl,
                model: stored.embedding.model,
                dimensions: stored.embedding.dimensions,
                hasApiKey: stored.embedding.apiKey !== null
              }
          }

      const jobs = sql<{ value: string }>`SELECT value FROM instance_settings WHERE key = 'aiJobs'`.pipe(
        Effect.map(([row]): AiJobs => {
          const stored = row === undefined ? undefined : decodeJobs(row.value)
          return stored === undefined || stored._tag === "None" ? defaultAiJobs : { ...defaultAiJobs, ...stored.value }
        }),
        Effect.orDie
      )

      const setJobs = (patch: Partial<AiJobs>) =>
        Effect.gen(function*() {
          const next = { ...(yield* jobs), ...patch }
          yield* sql`
            INSERT INTO instance_settings (key, value) VALUES ('aiJobs', ${JSON.stringify(next)})
            ON CONFLICT (key) DO UPDATE SET value = excluded.value
          `.pipe(Effect.orDie)
          return next
        })

      const plan = (input: AiSetupInput) =>
        Effect.gen(function*() {
          const stored = yield* readStored
          const keep = (given: string | undefined, sealed: string | null | undefined) =>
            given === undefined ? open(sealed ?? null) : Effect.succeed(clean(given))
          const apiKey = yield* keep(input.apiKey, stored?.apiKey)
          const baseUrl = clean(input.baseUrl)
          const embedding = input.embedding ?? null
          if (embedding === null) return { provider: input.provider, baseUrl, chatModel: input.chatModel.trim(), apiKey, embedding: null }
          const embeddingBaseUrl = clean(embedding.baseUrl)
          // Embeddings from the same provider use the same key unless given their own.
          const sameProvider = embedding.provider === input.provider && embeddingBaseUrl === baseUrl
          return {
            provider: input.provider,
            baseUrl,
            chatModel: input.chatModel.trim(),
            apiKey,
            embedding: {
              provider: embedding.provider,
              baseUrl: embeddingBaseUrl,
              model: embedding.model.trim(),
              apiKey: (yield* keep(embedding.apiKey, stored?.embedding?.apiKey)) ?? (sameProvider ? apiKey : null)
            }
          } satisfies PlainSetup
        })

      const save = (setup: PlainSetup, dimensions: number | null) =>
        Effect.gen(function*() {
          const stored: StoredSetup = {
            provider: setup.provider,
            baseUrl: setup.baseUrl,
            chatModel: setup.chatModel,
            apiKey: yield* seal(setup.apiKey),
            embedding: setup.embedding === null || dimensions === null
              ? null
              : { ...setup.embedding, apiKey: yield* seal(setup.embedding.apiKey), dimensions }
          }
          yield* sql`
            INSERT INTO instance_settings (key, value) VALUES ('ai', ${JSON.stringify(stored)})
            ON CONFLICT (key) DO UPDATE SET value = excluded.value
          `
        }).pipe(Effect.orDie)

      const clear = sql`DELETE FROM instance_settings WHERE key = 'ai'`.pipe(Effect.asVoid, Effect.orDie)

      const enabled = sql`SELECT 1 FROM instance_settings WHERE key = 'aiOff'`.pipe(Effect.map((rows) => rows.length === 0), Effect.orDie)
      const setEnabled = (on: boolean) =>
        (on ? sql`DELETE FROM instance_settings WHERE key = 'aiOff'` : sql`INSERT OR REPLACE INTO instance_settings (key, value) VALUES ('aiOff', 'true')`).pipe(
          Effect.asVoid,
          Effect.orDie
        )

      const resolved = Effect.gen(function*() {
          if (builtIn) return (yield* enabled) ? { ...workersAiSetup, jobs: yield* jobs } satisfies ResolvedAi : undefined
          const stored = yield* readStored
          if (stored === null) return undefined
          return {
            provider: stored.provider,
            baseUrl: stored.baseUrl,
            chatModel: stored.chatModel,
            apiKey: yield* open(stored.apiKey),
            embedding: stored.embedding === null ? null : { ...stored.embedding, apiKey: yield* open(stored.embedding.apiKey) },
            jobs: yield* jobs
          } satisfies ResolvedAi
        })

      const setup = builtIn ? Effect.map(enabled, (on) => on ? toSetup(workersAiSetup) : null) : Effect.map(readStored, toSetup)
      return AiSettings.of({ setup, jobs, setJobs, plan, save, clear, setEnabled, resolved })
    })
  )
}
