import type { Actor, User } from "@aruvi/api/domain/User"
import { Context, Effect, Layer } from "effect"
import { HttpServerRequest } from "effect/http"
import { readVisit, VISIT } from "../../Visit.ts"
import { Who } from "./Who.ts"

/**
 * Who an MCP tool call acts for. MCP tools call the REST handlers in-process,
 * and only that code sets this, so no request can claim it.
 */
export const InProcessCaller = Context.Reference<{ readonly user: User; readonly actor: Actor } | undefined>(
  "aruvi/InProcessCaller",
  { defaultValue: () => undefined }
)

/** Who a library's visitor is, as the accounts found out before the request got here. */
export const Visiting = Layer.succeed(Who, {
  ask: Effect.gen(function*() {
    const caller = yield* InProcessCaller
    if (caller !== undefined) return { ...caller, cookie: false }
    const visit = (yield* HttpServerRequest.HttpServerRequest).headers[VISIT]
    return visit === undefined ? undefined : readVisit(visit).visitor ?? undefined
  })
})
