import { strings } from "./strings.ts"

type English = typeof strings

/**
 * A translation of every string: the same keys as English, with each text
 * as any string and each function taking the same arguments. Typechecking
 * fails when a language misses one.
 */
export type Translation<T = English> = {
  readonly [K in keyof T]: T[K] extends (...args: infer A) => string ? (...args: A) => string
    : T[K] extends string ? string
    : Translation<T[K]>
}

/** The languages the app is written in, each named in its own words. */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
  { code: "pt", name: "Português" },
  { code: "ja", name: "日本語" },
  { code: "ta", name: "தமிழ்" }
] as const
export type Language = typeof LANGUAGES[number]["code"]

const loaders: Record<Exclude<Language, "en">, () => Promise<{ readonly default: Translation }>> = {
  es: () => import("./locales/es.ts"),
  de: () => import("./locales/de.ts"),
  fr: () => import("./locales/fr.ts"),
  pt: () => import("./locales/pt.ts"),
  ja: () => import("./locales/ja.ts"),
  ta: () => import("./locales/ta.ts")
}

const KEY = "aruvi-language"
const isLanguage = (code: string): code is Language => LANGUAGES.some((language) => language.code === code)

/** The language picked in Settings on this browser, or null to follow the browser's own. */
export const pickedLanguage = (): Language | null => {
  const saved = globalThis.localStorage?.getItem(KEY) ?? null
  return saved !== null && isLanguage(saved) ? saved : null
}

/** The picked language, else the first of the browser's that Aruvi speaks, else English. */
export const currentLanguage = (): Language => {
  const picked = pickedLanguage()
  if (picked !== null) return picked
  for (const tag of globalThis.navigator?.languages ?? []) {
    const base = tag.toLowerCase().split("-")[0] ?? ""
    if (isLanguage(base)) return base
  }
  return "en"
}

/** Saves the choice for this browser and reloads, so every screen redraws in it. */
export const pickLanguage = (code: Language | null) => {
  if (code === null) localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, code)
  location.reload()
}

// Nested objects are filled in place, so modules that kept `strings.settings` see the new words.
const fill = (target: Record<string, unknown>, source: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key]
    if (typeof value === "object" && value !== null && typeof current === "object" && current !== null) {
      fill(current as Record<string, unknown>, value as Record<string, unknown>)
    } else {
      target[key] = value
    }
  }
}

/** Puts the current language's words into `strings`. Runs once, before anything renders. */
export const loadLanguage = async () => {
  const code = currentLanguage()
  document.documentElement.lang = code
  if (code === "en") return
  const translation = await loaders[code]().then((module) => module.default, () => undefined)
  if (translation !== undefined) fill(strings as unknown as Record<string, unknown>, translation as unknown as Record<string, unknown>)
}
