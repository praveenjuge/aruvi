import { Context } from "effect"
import { HttpApiMiddleware } from "effect/http-api"
import type { Actor, User } from "./domain/User.ts"
import { Forbidden, Unauthorized } from "./Errors.ts"

/** The public OAuth client the CLI and scripts sign in with, through the device flow. */
export const CLI_CLIENT_ID = "aruvi-cli"

/**
 * The public OAuth clients the browser extension signs in with, one per
 * browser family, so each can be disconnected on its own.
 */
export const EXTENSION_CLIENTS = {
  chromium: { clientId: "aruvi-extension-chromium", name: "Aruvi for Chrome" },
  firefox: { clientId: "aruvi-extension-firefox", name: "Aruvi for Firefox" }
} as const

/** Every client Aruvi itself makes, which sign in through the device flow. */
export const BUILT_IN_CLIENTS: ReadonlyArray<{ readonly clientId: string; readonly name: string }> = [
  { clientId: CLI_CLIENT_ID, name: "Aruvi CLI" },
  EXTENSION_CLIENTS.chromium,
  EXTENSION_CLIENTS.firefox
]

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
