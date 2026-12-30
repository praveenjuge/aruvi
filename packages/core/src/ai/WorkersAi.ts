import { Context, Effect, Schema } from "effect"
import { type Terms, unknownTerms } from "../Terms.ts"

/** The part of Cloudflare's AI binding that Aruvi uses. */
export interface AiBinding {
  readonly run: (model: string, input: Record<string, unknown>, options: { returnRawResponse: true }) => Promise<Response>
}

/** Cloudflare's own AI, which needs no keys. */
export class WorkersAi extends Context.Service<WorkersAi, {
  readonly binding: AiBinding
  /** When AI carries on, while the day's allowance or this person's part of it is used up. */
  readonly pausedUntil: () => number | undefined
  /** When the allowance everyone shares comes back, if it ran out here. */
  readonly ranOutUntil: () => number | undefined
  readonly ranOut: () => void
  /** Counts what was used today, in Cloudflare's own unit. */
  readonly count: (units: number) => void
}>()("aruvi/WorkersAi") {}

const DAY = 86_400_000

/**
 * Cloudflare's AI, with a note of when its allowance ran out. It starts again
 * at midnight UTC. The terms say when it does if someone else on this Aruvi
 * ran into that first, and how much of it one person may use.
 */
export const makeWorkersAi = (binding: AiBinding, terms: () => Pick<Terms, "aiPausedUntil" | "aiLimit"> = () => unknownTerms) => {
  const midnight = () => (Math.floor(Date.now() / DAY) + 1) * DAY
  const ahead = (time: number) => time > Date.now() ? time : undefined
  let until = 0
  let used = { until: 0, units: 0 }
  return WorkersAi.of({
    binding,
    pausedUntil: () => {
      const { aiLimit, aiPausedUntil } = terms()
      return ahead(Math.max(until, aiPausedUntil ?? 0, aiLimit !== null && used.units >= aiLimit ? used.until : 0))
    },
    ranOutUntil: () => ahead(until),
    ranOut: () => {
      until = midnight()
    },
    count: (units) => {
      used = { until: midnight(), units: units + (used.until === midnight() ? used.units : 0) }
    }
  })
}

/** Reads text and images, in many languages, and is on the free plan. */
export const CHAT_MODEL = "@cf/google/gemma-4-26b-a4b-it"
/** Cloudflare's price list in its AI unit, per token. Summaries are about nine parts reading to one part writing. */
const UNITS_PER_TOKEN = { chat: (0.9 * 9091 + 0.1 * 27273) / 1e6, embedding: 154 / 1e6 }
/** What this much of a kind of AI work takes of the day's allowance, about. */
export const unitsOf = ({ kind, tokens }: { readonly kind: string; readonly tokens: number }) =>
  tokens * (kind === "embedding" ? UNITS_PER_TOKEN.embedding : UNITS_PER_TOKEN.chat)
export const EMBEDDING_MODEL = "@cf/google/embeddinggemma-2"
/** Short vectors, so a whole library's fit in memory. */
export const DIMENSIONS = 256

/** Item text sent for a summary. The start says what a page is about, and a day's allowance reaches much further. */
export const MAX_AI_TEXT = 8_000
/** The largest image sent. It travels as text, which takes a third more, in a Worker's 128 MB. */
export const MAX_AI_IMAGE = 5 * 1024 * 1024

/** The daily allowance is used up. Being merely busy has another code. */
const usedUp = (message: string) => /\b3036\b|daily free allocation/i.test(message)

/** Troubles that pass: the allowance, too many requests at once, and Cloudflare's own faults. */
const passing = /\b(3036|3040|3007|3008|429|50\d)\b|capacity|allocation|timed? ?out|rate limit|overloaded|network/i

export class AiFailed extends Schema.TaggedError<AiFailed>()("AiFailed", {
  message: Schema.String,
  /** True for rate limits and outages, which a retry may get past. */
  retryable: Schema.Boolean
}) {
  static readonly from = (message: string) => {
    const retryable = passing.test(message)
    return new AiFailed({
      message: retryable ? "Cloudflare's AI is busy or has used up today's allowance. Try again later." : "Cloudflare's AI returned an error.",
      retryable
    })
  }
}

/** Runs a model. Cloudflare's answers have the shape of OpenAI's. */
export const runModel = (ai: WorkersAi["Service"], model: string, input: Record<string, unknown>) =>
  Effect.gen(function*() {
    const refuse = (message: string) => {
      if (usedUp(message)) ai.ranOut()
      return Effect.fail(AiFailed.from(message))
    }
    if (ai.pausedUntil() !== undefined) return yield* AiFailed.from("3036: The day's allowance is used up.")
    const answer = yield* Effect.tryPromise({
      try: async () => {
        const response = await ai.binding.run(model, input, { returnRawResponse: true })
        const text = await response.text()
        return { ok: response.ok, text: response.ok ? text : `${response.status} ${text}` }
      },
      catch: String
    }).pipe(Effect.catch((message) => Effect.succeed({ ok: false, text: message })))
    return answer.ok ? answer.text : yield* refuse(answer.text)
  })
