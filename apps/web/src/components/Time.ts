import { DateTime } from "effect"
import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"

const units: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 3600_000],
  ["month", 30 * 24 * 3600_000],
  ["week", 7 * 24 * 3600_000],
  ["day", 24 * 3600_000],
  ["hour", 3600_000],
  ["minute", 60_000]
]

// The app's language is set before this module loads.
const relative = new Intl.RelativeTimeFormat(document.documentElement.lang || "en", { numeric: "auto" })
const exact = new Intl.DateTimeFormat(document.documentElement.lang || "en", { dateStyle: "medium", timeStyle: "short" })

const relativeTime = (ms: number, now = DateTime.toEpochMillis(DateTime.nowUnsafe())) => {
  const diff = ms - now
  for (const [unit, size] of units) {
    if (Math.abs(diff) >= size) return relative.format(Math.round(diff / size), unit)
  }
  return strings.justNow
}

const thisYear = new Intl.DateTimeFormat(document.documentElement.lang || "en", { day: "numeric", month: "long" })
const anyYear = new Intl.DateTimeFormat(document.documentElement.lang || "en", { dateStyle: "long" })

export const dayOf = (ms: number) =>
  (new Date(ms).getFullYear() === new Date().getFullYear() ? thisYear : anyYear).format(ms)

/** The day, as a heading: today and yesterday by name. */
export const dayName = (ms: number) => {
  const midnight = new Date().setHours(0, 0, 0, 0)
  if (ms >= midnight) return strings.activity.today
  return ms >= new Date(midnight).setDate(new Date(midnight).getDate() - 1) ? strings.activity.yesterday : dayOf(ms)
}

const clock = new Intl.DateTimeFormat(document.documentElement.lang || "en", { timeStyle: "short" })

export const clockTime = (ms: number) => clock.format(ms)

export const timeOfDay = <M>(h: Html.H<M>, ms: number) =>
  h.time.attrs({ datetime: DateTime.formatIso(DateTime.makeUnsafe(ms)), title: exactTime(ms) }).children(clockTime(ms))

export const exactTime = (ms: number) => exact.format(ms)

export const timeView = <M>(h: Html.H<M>, ms: number) =>
  h.time.attrs({ datetime: DateTime.formatIso(DateTime.makeUnsafe(ms)), title: exactTime(ms) }).children(relativeTime(ms))
