import { readVisit } from "./Visit.ts"

/** How long an answer from the accounts holds. A sign-out ends it at once, and libraries hear of new limits themselves. */
const HOLDS = 60_000
const MAX_KNOWN = 1000

interface Known {
  readonly visit: string
  readonly library: string
  readonly at: number
}

/**
 * Who the accounts said was visiting, by what they signed in with, in this
 * copy of the Worker's memory. Only people who are signed in are in it, so how
 * fast an answer comes tells a stranger nothing.
 */
const known = new Map<string, Known>()

/** An open tab belongs to the accounts and `Tabs`, never to a library. */
const TABS = "/api/v1/events"

/** What a visit depends on, as a digest, so no password or token stays in memory. Undefined for someone who sends none. */
export const visitorKey = async ({ origin, pathname }: URL, headers: Headers) => {
  const authorization = headers.get("authorization")
  const cookie = headers.get("cookie")
  const door = /^\/(mcp|opds|api\/v1)(?:\/|$)/.exec(pathname)?.[1]
  if (door === undefined || pathname === TABS || (authorization === null && cookie === null)) return undefined
  const text = JSON.stringify([origin, door, authorization, cookie])
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("base64")
}

export const remember = (key: string, visit: string) => {
  const { visitor, library, at } = readVisit(visit)
  if (visitor === null) return
  known.delete(key)
  known.set(key, { visit, library, at })
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!)
}

export const forget = (key: string) => void known.delete(key)

/** The visit, if it still holds, and whose library they were in last, which it's worth waking either way. */
export const recall = (key: string) => {
  const found = known.get(key)
  if (found === undefined) return undefined
  const age = Date.now() - found.at
  return { library: found.library, visit: age < HOLDS ? found.visit : undefined }
}
