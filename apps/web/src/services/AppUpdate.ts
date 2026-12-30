import { Effect } from "effect"
import { Toaster } from "effect/ui/kit"
import { strings } from "../strings.ts"

/** The toast that offers a reload once a newer Aruvi is on the server. */
export const UPDATE_TOAST = "app-update"

/** For a tab that's never left: an idle one keeps its connection through an update, so nothing else tells it. */
const LOOK_EVERY = "5 minutes"

/** The files a page starts the app with. Their names change with anything in the app. */
const startFiles = (page: Document) =>
  [...page.querySelectorAll('script[type="module"][src^="/assets/"], link[rel="stylesheet"][href^="/assets/"]')]
    .map((element) => element.getAttribute("src") ?? element.getAttribute("href"))
    .join()

// Read as this loads, before a page opened later adds styles of its own.
const running = startFiles(document)

const newestFiles = Effect.tryPromise(async () => {
  const response = await fetch("/", { cache: "no-cache" })
  return response.ok ? startFiles(new DOMParser().parseFromString(await response.text(), "text/html")) : ""
})

/**
 * Looks now and then whether the server has a newer app than this tab, and
 * says so once for each version. Never reloads by itself, since someone may be
 * writing a note. `look` looks right away.
 */
export const watchForUpdate = Effect.gen(function*() {
  const toaster = yield* Toaster
  let seen = running
  const look = newestFiles.pipe(
    Effect.flatMap((files) => {
      // Nothing to compare with: another page answered, such as a hotel's Wi-Fi sign-in.
      if (files === "" || files === seen) return Effect.void
      seen = files
      return files === running
        ? toaster.close(UPDATE_TOAST)
        : toaster.add({ id: UPDATE_TOAST, title: strings.changes.newVersion, type: "info", timeout: 0 })
    }),
    Effect.ignore
  )
  yield* Effect.suspend(() => document.hidden ? Effect.void : look).pipe(Effect.delay(LOOK_EVERY), Effect.forever, Effect.forkScoped)
  return { look }
})
