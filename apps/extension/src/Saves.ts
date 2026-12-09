import { Effect } from "effect"
import { Aruvi, isSaveable, type PageToSave } from "./Aruvi.ts"
import { ConnectionError } from "./Connection.ts"
import { strings } from "./strings.ts"

const notSaveable = new ConnectionError({ message: strings.cantSave.hint, signedOut: false })

/** Saves a web page or a link. Saving one already in Aruvi moves it to the top. */
export const savePage = Effect.fnUntraced(function*(page: PageToSave) {
  if (!isSaveable(page.url)) return yield* notSaveable
  const title = page.title?.trim()
  return yield* (yield* Aruvi).call((client) =>
    client.items.saveLink({
      payload: {
        url: page.url,
        ...(title === undefined || title === "" ? {} : { title }),
        ...(page.html === undefined ? {} : { html: page.html })
      }
    }))
})

/** Quotes each line, so a selection reads as a quote from its page. */
const quote = (text: string) => text.trim().split(/\r?\n/).map((line) => `> ${line}`).join("\n")

/** Saves selected text as a note, quoted, with a link back to its page. */
export const saveSelection = Effect.fnUntraced(function*(selection: string, page: PageToSave) {
  const title = page.title?.trim() || page.url
  const source = isSaveable(page.url) ? `\n\n[${title.replace(/[[\]]/g, "")}](${page.url})` : ""
  return yield* (yield* Aruvi).call((client) =>
    client.items.saveNote({ payload: { title, note: `${quote(selection)}${source}` } }))
})
