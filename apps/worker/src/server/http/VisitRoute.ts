import { Unauthorized } from "@aruvi/api/Errors"
import { Usage } from "@aruvi/core/account/Usage"
import { shareOwner } from "@aruvi/core/shares/ShareToken"
import { Effect } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { isForAccounts, VISIT, type Visitor, writeVisit } from "../../Visit.ts"
import { AgentTokens } from "../AgentTokens.ts"
import { notFoundPage } from "./SharedRoute.ts"
import { SignedIn } from "./SignedIn.ts"

/**
 * Everything that isn't the accounts' own is for someone's library. The Worker
 * asks here first, without what's being sent. The answer is either a refusal
 * for whoever asked, or whose library it's for, with who is visiting.
 */
export const VisitRoute = HttpRouter.add(
  "*",
  "/*",
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const tokens = yield* AgentTokens
    const signedIn = yield* SignedIn
    const usage = yield* Usage
    const path = request.url.split("?", 1)[0]!
    const visit = (library: string, visitor: Visitor | null) =>
      Effect.map(usage.terms(library), (terms) => HttpServerResponse.empty({ headers: { [VISIT]: writeVisit({ library, visitor, terms }) } }))

    if (path === "/mcp") {
      const agent = yield* tokens.authenticate(request.headers["authorization"]).pipe(Effect.result)
      if (agent._tag === "Success") return yield* visit(agent.success.user.id, { ...agent.success, cookie: false })
      const { error, message } = agent.failure
      // Points the client at the discovery document, so it can sign the person in.
      return HttpServerResponse.jsonUnsafe(
        { jsonrpc: "2.0", error: { code: -32001, message }, id: null },
        { status: 401, headers: { "www-authenticate": tokens.challenge(error) } }
      )
    }
    if (path.startsWith("/s/")) {
      // Anyone may open a shared link. Its library decides whether it still works.
      const owner = shareOwner(path.split("/")[2]!)
      if (owner === undefined || (yield* tokens.user(owner)) === undefined) return notFoundPage
      return yield* visit(owner, null)
    }
    if (path === "/opds" || path.startsWith("/opds/")) {
      const reader = yield* signedIn.askReader
      if (reader !== undefined) return yield* visit(reader.user.id, reader)
      return HttpServerResponse.text("Sign in with a personal API token as the password.", {
        status: 401,
        headers: { "www-authenticate": `Basic realm="Aruvi", charset="UTF-8"`, "cache-control": "no-store" }
      })
    }
    if (!path.startsWith("/api/v1/") || isForAccounts(path)) return HttpServerResponse.empty({ status: 404 })
    const visitor = yield* signedIn.ask
    if (visitor !== undefined) return yield* visit(visitor.user.id, visitor)
    const message = "Sign in to continue."
    return path.startsWith("/api/v1/files/")
      ? HttpServerResponse.text(message, { status: 401 })
      : HttpServerResponse.jsonUnsafe(new Unauthorized({ message }), { status: 401 })
  })
)
