import { DateTime } from "effect"
import type { Html } from "effect/ui/html"

const units: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 3600_000],
  ["month", 30 * 24 * 3600_000],
  ["week", 7 * 24 * 3600_000],
  ["day", 24 * 3600_000],
  ["hour", 3600_000],
  ["minute", 60_000]
]

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" })
const exact = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" })

/** "3 days ago", or "just now" for the last minute. */
const relativeTime = (ms: number, now = DateTime.toEpochMillis(DateTime.nowUnsafe())) => {
  const diff = ms - now
  for (const [unit, size] of units) {
    if (Math.abs(diff) >= size) return relative.format(Math.round(diff / size), unit)
  }
  return "just now"
}

export const exactTime = (ms: number) => exact.format(ms)

/** A relative date with the exact time on hover. */
export const timeView = <M>(h: Html.H<M>, ms: number) =>
  h.time.attrs({ datetime: DateTime.formatIso(DateTime.makeUnsafe(ms)), title: exactTime(ms) }).children(relativeTime(ms))
