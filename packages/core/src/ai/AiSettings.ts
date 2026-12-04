import { Clock, Context, Effect, Layer, Schema } from "effect"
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
  readonly source: "user" | "instance"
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
  readonly instance: Effect.Effect<AiSetup | null>
  readonly user: (userId: string) => Effect.Effect<AiSetup | null>
  readonly jobs: Effect.Effect<AiJobs>
  readonly setJobs: (jobs: Partial<AiJobs>) => Effect.Effect<AiJobs>
  /** Merges an input with the stored keys, so a form needn't resend them. */
  readonly plan: (scope: { userId: string } | "instance", input: AiSetupInput) => Effect.Effect<PlainSetup>
  readonly save: (scope: { userId: string } | "instance", setup: PlainSetup, dimensions: number | null) => Effect.Effect<void>
  readonly clear: (scope: { userId: string } | "instance") => Effect.Effect<void>
  /** The setup a library's AI work uses: the person's own, else the instance default. */
  readonly effective: (userId: string) => Effect.Effect<ResolvedAi | undefined>
  /** Users whose AI comes from the instance default, for a backfill after it changes. */
  readonly usersOnDefault: Effect.Effect<ReadonlyArray<string>>
}>()("aruvi/AiSettings") {
  static readonly layer = Layer.effect(
    AiSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const secrets = yield* Secrets
      const seal = (value: string | null) => value === null ? Effect.succeed(null) : secrets.seal(value)
      const open = (value: string | null) =>
        value === null ? Effect.succeed(null) : Effect.map(secrets.open(value), (opened) => opened ?? null)

      const readStored = (scope: { userId: string } | "instance") =>
        (scope === "instance"
          ? sql<{ value: string }>`SELECT value FROM instance_settings WHERE key = 'ai'`
          : sql<{ value: string | null }>`SELECT ai AS value FROM user_settings WHERE user_id = ${scope.userId}`
        ).pipe(
          Effect.map(([row]) => row?.value == null ? undefined : decodeStored(row.value)),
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

      const plan = (scope: { userId: string } | "instance", input: AiSetupInput) =>
        Effect.gen(function*() {
          const stored = yield* readStored(scope)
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

      const save = (scope: { userId: string } | "instance", setup: PlainSetup, dimensions: number | null) =>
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
          const json = JSON.stringify(stored)
          if (scope === "instance") {
            yield* sql`
              INSERT INTO instance_settings (key, value) VALUES ('ai', ${json})
              ON CONFLICT (key) DO UPDATE SET value = excluded.value
            `
          } else {
            const now = yield* Clock.currentTimeMillis
            yield* sql`
              INSERT INTO user_settings (user_id, data, ai, updated_at) VALUES (${scope.userId}, '{}', ${json}, ${now})
              ON CONFLICT (user_id) DO UPDATE SET ai = excluded.ai, updated_at = excluded.updated_at
            `
          }
        }).pipe(Effect.orDie)

      const clear = (scope: { userId: string } | "instance") =>
        (scope === "instance"
          ? sql`DELETE FROM instance_settings WHERE key = 'ai'`
          : sql`UPDATE user_settings SET ai = NULL WHERE user_id = ${scope.userId}`
        ).pipe(Effect.asVoid, Effect.orDie)

      const effective = (userId: string) =>
        Effect.gen(function*() {
          const own = yield* readStored({ userId })
          const stored = own ?? (yield* readStored("instance"))
          if (stored === null) return undefined
          return {
            source: own === null ? "instance" : "user",
            provider: stored.provider,
            baseUrl: stored.baseUrl,
            chatModel: stored.chatModel,
            apiKey: yield* open(stored.apiKey),
            embedding: stored.embedding === null ? null : { ...stored.embedding, apiKey: yield* open(stored.embedding.apiKey) },
            jobs: yield* jobs
          } satisfies ResolvedAi
        })

      const usersOnDefault = sql<{ id: string }>`
        SELECT u.id FROM user u LEFT JOIN user_settings s ON s.user_id = u.id WHERE s.ai IS NULL
      `.pipe(Effect.map((rows) => rows.map((row) => row.id)), Effect.orDie)

      return AiSettings.of({
        instance: Effect.map(readStored("instance"), toSetup),
        user: (userId) => Effect.map(readStored({ userId }), toSetup),
        jobs,
        setJobs,
        plan,
        save,
        clear,
        effective,
        usersOnDefault
      })
    })
  )
}
