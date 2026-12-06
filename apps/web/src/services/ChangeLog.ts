import type { ChangeResult } from "@aruvi/api/domain/Item"
import { Context, Effect, Fiber, Layer, Predicate, Ref } from "effect"
import { Reactivity } from "effect/reactivity"
import { Toaster } from "effect/ui/kit"
import { strings } from "../strings.ts"
import { ApiClient, Keys } from "./ApiClient.ts"

/** The message of an API error, or a plain fallback. */
const errorMessage = (error: unknown) =>
  Predicate.isObject(error) && "message" in error && typeof error.message === "string" &&
    "_tag" in error && ["BadRequest", "NotFound", "Conflict", "Forbidden"].includes(String(error._tag))
    ? error.message
    : strings.errors.generic

export const undoToastPrefix = "change:"

/**
 * Runs changes to the library, shows what each did in a toast with an Undo
 * button, refreshes what it touched, and remembers it for Cmd+Z.
 */
export class ChangeLog extends Context.Service<ChangeLog, {
  /** Runs a change. Fails are shown as a toast; the result is `undefined` then. */
  readonly run: <A, E>(
    effect: Effect.Effect<A, E>,
    options: { readonly keys: ReadonlyArray<string>; readonly change: (a: A) => ChangeResult | undefined; readonly quiet?: boolean }
  ) => Effect.Effect<A | undefined>
  readonly undo: (activityId: string) => Effect.Effect<void>
  readonly redo: (activityId: string) => Effect.Effect<void>
  readonly undoLast: Effect.Effect<void>
  readonly notify: (title: string, type?: "info" | "error") => Effect.Effect<void>
}>()("aruvi/web/ChangeLog") {
  static readonly layer = Layer.effect(
    ChangeLog,
    Effect.gen(function*() {
      const api = yield* ApiClient
      const reactivity = yield* Reactivity.Reactivity
      const toaster = yield* Toaster
      const recent = yield* Ref.make<ReadonlyArray<string>>([])
      let counter = 0

      const notify = (title: string, type: "info" | "error" = "info") =>
        toaster.add({
          id: `note:${++counter}`,
          title,
          type,
          ...(type === "error" ? { priority: "high" as const, timeout: 8000 } : {})
        })

      const announce = (change: ChangeResult) =>
        change.activityId === null
          ? notify(change.summary)
          : Ref.update(recent, (ids) => [...ids.slice(-49), change.activityId!]).pipe(
            Effect.andThen(toaster.add({ id: `${undoToastPrefix}${change.activityId}`, title: change.summary, type: "change", timeout: 7000 }))
          )

      const run = <A, E>(
        effect: Effect.Effect<A, E>,
        options: { readonly keys: ReadonlyArray<string>; readonly change: (a: A) => ChangeResult | undefined; readonly quiet?: boolean }
      ) =>
        effect.pipe(
          Effect.tap(() => reactivity.invalidate([...options.keys, Keys.activity])),
          Effect.tap((result) => {
            const change = options.change(result)
            return change === undefined || options.quiet ? Effect.void : announce(change)
          }),
          Effect.catchCause((cause) => {
            const failure = cause.reasons.find((reason) => reason._tag === "Fail")
            return notify(errorMessage(failure?._tag === "Fail" ? failure.error : undefined), "error").pipe(Effect.as(undefined))
          }),
          // A change runs to the end even when the page that started it
          // closes, so leaving right after a click doesn't drop the change.
          Effect.forkDetach({ startImmediately: true }),
          Effect.flatMap(Fiber.join)
        )

      const undo = (activityId: string) =>
        run(api.activity.undo({ params: { id: activityId }, query: {} }), {
          keys: [Keys.items, Keys.folders, Keys.tags],
          change: (change) => change
        }).pipe(
          Effect.andThen(Ref.update(recent, (ids) => ids.filter((id) => id !== activityId))),
          Effect.andThen(toaster.close(`${undoToastPrefix}${activityId}`))
        )

      const redo = (activityId: string) =>
        run(api.activity.redo({ params: { id: activityId }, query: {} }), {
          keys: [Keys.items, Keys.folders, Keys.tags],
          change: (change) => change
        }).pipe(Effect.asVoid)

      const undoLast = Ref.modify(recent, (ids) => [ids.at(-1), ids.slice(0, -1)]).pipe(
        Effect.flatMap((id) => id === undefined ? notify(strings.changes.nothingToUndo) : undo(id))
      )

      return ChangeLog.of({ run, undo, redo, undoLast, notify })
    })
  )
}
