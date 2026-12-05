import { Context } from "effect"
import { HttpApiMiddleware } from "effect/http-api"
import type { Actor, User } from "./domain/User.ts"
import { Forbidden, Unauthorized } from "./Errors.ts"

/** The public OAuth client the CLI and scripts sign in with, through the device flow. */
export const CLI_CLIENT_ID = "aruvi-cli"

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
