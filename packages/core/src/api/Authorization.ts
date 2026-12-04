import { Context } from "effect"
import { HttpApiMiddleware } from "effect/http-api"
import type { Actor, User } from "../domain/User.ts"
import { Forbidden, Unauthorized } from "./Errors.ts"

/** The signed-in user a request acts for, and who is acting. */
export class CurrentUser extends Context.Service<CurrentUser, {
  readonly user: User
  readonly actor: Actor
}>()("aruvi/CurrentUser") {}

/**
 * Accepts a Better Auth session cookie from the web app, or an OAuth access
 * token from an agent.
 */
export class Authorization extends HttpApiMiddleware.Service<Authorization, {
  provides: CurrentUser
}>()("aruvi/Authorization", {
  error: [Unauthorized, Forbidden]
}) {}
