import { Effect, Stream } from "effect"
import { Mount } from "effect/ui"

/**
 * Puts the cursor in a field that opened from a button or a menu. The
 * browser's `autofocus` only works while nothing else has focus, and that
 * button does. It waits two frames, so a menu or sheet that closes with the
 * same press has let go of it.
 */
export const TakeFocus = Mount.makeStream("TakeFocus", {}, (field: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const frame = { id: 0 }
        frame.id = requestAnimationFrame(() => {
          frame.id = requestAnimationFrame(() => field.focus())
        })
        return frame
      }),
      (frame) => Effect.sync(() => cancelAnimationFrame(frame.id))
    )
  ))
