import { Duration, Effect } from "effect"
import type { ConnectionError } from "./Connection.ts"
import { strings } from "./strings.ts"
import { WebExtension } from "./WebExtension.ts"

export const badgeColors = { saved: "#2b7a3b", failed: "#c42b1c" } as const

/** A check on the button for a moment after a save, or a `!` that says what went wrong. */
export const showResult = Effect.fnUntraced(function*(tabId: number | undefined, error: ConnectionError | undefined) {
  const browser = yield* WebExtension
  if (error === undefined) {
    yield* browser.badge(tabId, { text: "✓", color: badgeColors.saved, title: strings.badge.saved })
    yield* Effect.sleep(Duration.seconds(3))
    yield* browser.badge(tabId, { text: "", color: badgeColors.saved, title: strings.appName })
  } else {
    yield* browser.badge(tabId, { text: "!", color: badgeColors.failed, title: strings.badge.failed(error.message) })
  }
})

/** Clears the button, so a `!` from an earlier failure doesn't outlast a save. */
export const clearBadge = (tabId: number | undefined) =>
  Effect.flatMap(Effect.service(WebExtension), (browser) =>
    browser.badge(tabId, { text: "", color: badgeColors.saved, title: strings.appName }))
