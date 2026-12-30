import { Context, Effect, Schema } from "effect"

/** The part of Cloudflare's AI binding that Aruvi uses. */
export interface AiBinding {
  readonly run: (model: string, input: Record<string, unknown>, options: { returnRawResponse: true }) => Promise<Response>
  /** Turns a file into Markdown. For a PDF no model runs, so it's free. */
  readonly toMarkdown: (file: { readonly name: string; readonly blob: Blob }) => Promise<
    { readonly format: "markdown" | "text"; readonly data: string } | { readonly format: "error"; readonly error: string }
  >
}

/** Cloudflare's own AI, which needs no keys. */
export class WorkersAi extends Context.Service<WorkersAi, {
  readonly binding: AiBinding
  /** When the day's free allowance comes back, once it has run out. */
  readonly pausedUntil: () => number | undefined
  readonly pause: () => void
}>()("aruvi/WorkersAi") {}

const DAY = 86_400_000

/** Cloudflare's AI, with a note of when its allowance ran out. It starts again at midnight UTC. */
export const makeWorkersAi = (binding: AiBinding) => {
  let until = 0
  return WorkersAi.of({
    binding,
    pausedUntil: () => until > Date.now() ? until : undefined,
    pause: () => {
      until = (Math.floor(Date.now() / DAY) + 1) * DAY
    }
  })
}

/** Reads text and images, in many languages, and is on the free plan. */
export const CHAT_MODEL = "@cf/google/gemma-4-26b-a4b-it"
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
      if (usedUp(message)) ai.pause()
      return Effect.fail(AiFailed.from(message))
    }
    if (ai.pausedUntil() !== undefined) return yield* refuse("3036: The day's allowance is used up.")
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
