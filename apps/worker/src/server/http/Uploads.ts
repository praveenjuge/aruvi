import { BadRequest } from "@aruvi/api/Errors"
import { Effect, Stream } from "effect"
import type { Multipart } from "effect/http"

const interrupted = new BadRequest({ message: "The upload didn't arrive in full. Please try again." })

/**
 * Reads an upload as it comes in. Its file goes straight to `keep`, and the
 * text fields around it are handed back. If the rest never arrives, `discard`
 * gets what was kept.
 */
export const readUpload = <A, E>(
  parts: Stream.Stream<Multipart.Part, Multipart.MultipartError>,
  keep: (file: Stream.Stream<Uint8Array, BadRequest>) => Effect.Effect<A, E>,
  discard: (kept: A) => Effect.Effect<void> = () => Effect.void
) =>
  Effect.suspend(() => {
    const fields: { [name: string]: string | undefined } = {}
    let kept: { readonly file: A; readonly name: string } | undefined
    return Stream.runForEach(Stream.mapError(parts, () => interrupted), (part): Effect.Effect<void, E | BadRequest> => {
      if (part._tag === "Field") return Effect.sync(() => void (fields[part.key] = part.value))
      const content = Stream.mapError(part.content, () => interrupted)
      if (part.key !== "file" || kept !== undefined) return Stream.runDrain(content)
      return Effect.map(keep(content), (file) => void (kept = { file, name: part.name }))
    }).pipe(
      Effect.flatMap(() => kept === undefined ? Effect.fail(new BadRequest({ message: "Choose a file to upload." })) : Effect.succeed({ ...kept, fields })),
      Effect.onError(() => kept === undefined ? Effect.void : discard(kept.file))
    )
  })
