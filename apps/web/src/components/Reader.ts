import { Effect, Queue, Schema, Stream } from "effect"
import { Command, Mount } from "effect/ui"

/** A highlight as the reader finds it on the page: its words, and a little of the text before them. */
export const Mark = Schema.Struct({ id: Schema.String, quote: Schema.String, prefix: Schema.String })
export type Mark = typeof Mark.Type

/** What the reader reports: text the person selected, where to show the button for it, or that it's gone. */
export type ReaderEvent =
  | { readonly _tag: "Selected"; readonly quote: string; readonly prefix: string; readonly top: number; readonly left: number }
  | { readonly _tag: "Cleared" }

const HIGHLIGHT_NAME = "aruvi-highlight"

/**
 * The page's text with the whitespace taken out, and where each character
 * came from, so a passage is found however the browser spaced the copy.
 */
const flatten = (root: HTMLElement) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Array<Text> = []
  const chars: Array<string> = []
  const at: Array<number> = []
  const offsets: Array<number> = []
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.nodeValue ?? ""
    const index = nodes.push(node as Text) - 1
    for (let offset = 0; offset < text.length; offset++) {
      const char = text[offset]!
      if (/\s/.test(char)) continue
      chars.push(char)
      at.push(index)
      offsets.push(offset)
    }
  }
  return { text: chars.join(""), nodes, at, offsets }
}

const squash = (text: string) => text.replace(/\s+/g, "")

/** Where a highlight is on the page, after its prefix when that still matches. */
const locate = (flat: ReturnType<typeof flatten>, mark: Mark): Range | undefined => {
  const key = squash(mark.quote)
  if (key === "") return undefined
  const prefix = squash(mark.prefix).slice(-40)
  const withPrefix = prefix === "" ? -1 : flat.text.indexOf(prefix + key)
  const start = withPrefix >= 0 ? withPrefix + prefix.length : flat.text.indexOf(key)
  if (start < 0) return undefined
  const end = start + key.length - 1
  const range = document.createRange()
  range.setStart(flat.nodes[flat.at[start]!]!, flat.offsets[start]!)
  range.setEnd(flat.nodes[flat.at[end]!]!, flat.offsets[end]! + 1)
  return range
}

/** Paints highlights with the CSS Custom Highlight API, which leaves the page's own markup alone. */
const paint = (node: HTMLElement, marks: ReadonlyArray<Mark>) => {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") return
  const flat = flatten(node)
  const ranges = marks.map((mark) => locate(flat, mark)).filter((range): range is Range => range !== undefined)
  CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges))
}

/**
 * Paints a page's highlights and reports text the person selects in it.
 * The button for a selection lives in `.highlight-pop`, outside the page, so
 * pressing it doesn't count as clearing the selection.
 */
export const ReaderMarks = Mount.makeStream(
  "ReaderMarks",
  { args: { marks: Schema.Array(Mark) } },
  (node: HTMLElement, { marks }, changes) =>
    Stream.callback<ReaderEvent>(Effect.fnUntraced(function*(queue) {
      let current = marks
      let pressingPop = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const report = () => {
        const selection = document.getSelection()
        if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
          if (!pressingPop) Queue.offerUnsafe(queue, { _tag: "Cleared" })
          return
        }
        const range = selection.getRangeAt(0)
        const quote = selection.toString().trim()
        if (!node.contains(range.commonAncestorContainer) || quote.length < 2) {
          if (!pressingPop) Queue.offerUnsafe(queue, { _tag: "Cleared" })
          return
        }
        const before = document.createRange()
        before.setStart(node, 0)
        before.setEnd(range.startContainer, range.startOffset)
        const box = range.getBoundingClientRect()
        const frame = node.getBoundingClientRect()
        Queue.offerUnsafe(queue, {
          _tag: "Selected",
          quote: quote.slice(0, 5000),
          prefix: before.toString().slice(-80),
          top: Math.round(box.top - frame.top),
          left: Math.round(box.left - frame.left + box.width / 2)
        })
      }
      const onSelection = () => {
        clearTimeout(timer)
        timer = setTimeout(report, 200)
      }
      const onPointerDown = (event: PointerEvent) => {
        pressingPop = event.target instanceof Element && event.target.closest(".highlight-pop") !== null
      }
      // The page re-renders under the paint when its text changes, so it's painted again.
      const observer = new MutationObserver(() => paint(node, current))
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          paint(node, current)
          document.addEventListener("selectionchange", onSelection)
          document.addEventListener("pointerdown", onPointerDown, true)
          observer.observe(node, { childList: true, subtree: true, characterData: true })
        }),
        () =>
          Effect.sync(() => {
            clearTimeout(timer)
            document.removeEventListener("selectionchange", onSelection)
            document.removeEventListener("pointerdown", onPointerDown, true)
            observer.disconnect()
            if (typeof CSS !== "undefined" && "highlights" in CSS) CSS.highlights.delete(HIGHLIGHT_NAME)
          })
      )
      yield* Stream.runForEach(changes, ({ marks }) =>
        Effect.sync(() => {
          // A new highlight replaces the selection it was made from.
          if (marks.length > current.length) document.getSelection()?.removeAllRanges()
          pressingPop = false
          current = marks
          paint(node, current)
        })).pipe(Effect.forkScoped)
    }))
)

/** Reports a click on text that opens its editor: not one that follows a link or ends a selection. */
export const EditOnClick = Mount.makeStream("EditOnClick", {}, (node: HTMLElement) =>
  Stream.callback<void>(Effect.fnUntraced(function*(queue) {
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("a") !== null) return
      if (document.getSelection()?.isCollapsed === false) return
      Queue.offerUnsafe(queue, undefined)
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => node.addEventListener("click", onClick)),
      () => Effect.sync(() => node.removeEventListener("click", onClick))
    )
  })))

/** Plain sentences from a page's markdown, in pieces short enough for every browser's voice. */
export const speakable = (markdown: string): ReadonlyArray<string> =>
  markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .split(/\n\s*\n/)
    .map((block) => block.replace(/^[\s>#*+-]+|[*_`|~]+/gm, " ").replace(/\s+/g, " ").trim())
    .filter((block) => /\p{L}/u.test(block))
    .flatMap((block) => {
      const pieces: Array<string> = []
      let piece = ""
      for (const sentence of block.match(/[^.!?]+[.!?]*\s*/g) ?? [block]) {
        if (piece.length + sentence.length > 220 && piece !== "") {
          pieces.push(piece.trim())
          piece = ""
        }
        piece += sentence
      }
      if (piece.trim() !== "") pieces.push(piece.trim())
      return pieces
    })

/** Bumped by every start and stop, so a voice that was stopped doesn't go on to its next piece. */
let speaking = 0

export const canSpeak = () => typeof globalThis.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined"

/**
 * Reads text aloud with the browser's own voice, piece by piece, and ends
 * when it's done or stopped. Leaving the page stops it.
 */
export class Speak extends Command.Service<Speak>()("aruvi/Speak", {
  args: { pieces: Schema.Array(Schema.String), lang: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ pieces, lang }) =>
    Effect.callback<void>((resume) => {
      if (!canSpeak()) return resume(Effect.void)
      const synth = globalThis.speechSynthesis
      synth.cancel()
      const mine = ++speaking
      let index = 0
      let stopped = false
      const next = () => {
        if (stopped || mine !== speaking || index >= pieces.length) return resume(Effect.void)
        const utterance = new SpeechSynthesisUtterance(pieces[index++]!)
        if (lang !== "") utterance.lang = lang
        utterance.onend = next
        utterance.onerror = () => {
          stopped = true
          resume(Effect.void)
        }
        synth.speak(utterance)
      }
      next()
      return Effect.sync(() => {
        stopped = true
        synth.cancel()
      })
    })
  ))
}

/** Stops reading aloud; the `Speak` that was running then ends. */
export class StopSpeaking extends Command.Service<StopSpeaking>()("aruvi/StopSpeaking", {}) {
  static readonly layer = this.toLayer(Effect.succeed(() =>
    Effect.sync(() => {
      speaking++
      if (canSpeak()) globalThis.speechSynthesis.cancel()
    })
  ))
}
