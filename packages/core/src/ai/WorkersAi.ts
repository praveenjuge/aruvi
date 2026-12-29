import { Context } from "effect"

/** The part of Cloudflare's AI binding that Aruvi uses. */
export interface AiBinding {
  readonly run: (model: string, input: Record<string, unknown>, options: { returnRawResponse: true }) => Promise<Response>
}

export interface WorkersAi {
  readonly binding: AiBinding
  /** When the day's free allowance comes back, once it has run out. */
  readonly pausedUntil: () => number | undefined
  readonly pause: () => void
}

const DAY = 86_400_000

/** Cloudflare's AI, with a note of when its allowance ran out. It starts again at midnight UTC. */
export const makeWorkersAi = (binding: AiBinding): WorkersAi => {
  let until = 0
  return {
    binding,
    pausedUntil: () => until > Date.now() ? until : undefined,
    pause: () => {
      until = (Math.floor(Date.now() / DAY) + 1) * DAY
    }
  }
}

/** Cloudflare's own AI, which needs no keys. Missing only in tests that have no use for it, and then AI is off. */
export const WorkersAi = Context.Reference<WorkersAi | undefined>("aruvi/WorkersAi", { defaultValue: () => undefined })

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

/**
 * A `fetch` that answers OpenAI's chat and embeddings requests from
 * Cloudflare's AI, which speaks the same format.
 */
export const workersAiFetch = (ai: WorkersAi): typeof globalThis.fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { model, ...body } = await new Request(input as RequestInfo, init).json() as { model: string } & Record<string, unknown>
    const refuse = (message: string) => {
      if (usedUp(message)) ai.pause()
      return Response.json({ error: { message } }, { status: /\b(3036|3040|3007|3008)\b|capacity|allocation|timeout/i.test(message) ? 429 : 400 })
    }
    if (ai.pausedUntil() !== undefined) return refuse("3036: The day's allowance is used up.")
    try {
      const response = await ai.binding.run(
        model,
        // Thinking out loud would use up the allowance, and a summary doesn't need it.
        "messages" in body ? { ...body, chat_template_kwargs: { enable_thinking: false } } : { ...body, dimensions: DIMENSIONS },
        { returnRawResponse: true }
      )
      return response.ok ? response : refuse(await response.text())
    } catch (error) {
      return refuse(String(error))
    }
  }) as typeof globalThis.fetch
