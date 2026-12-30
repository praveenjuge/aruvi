import { Context } from "effect"
import { HttpApiMiddleware } from "effect/http-api"
import type { Actor, User } from "./domain/User.ts"
import { Forbidden, Unauthorized } from "./Errors.ts"

export const CLI_CLIENT_ID = "aruvi-cli"

/**
 * The public OAuth clients the browser extension signs in with, one per
 * browser family, so each can be disconnected on its own.
 */
export const EXTENSION_CLIENTS = {
  chromium: { clientId: "aruvi-extension-chromium", name: "Aruvi for Chrome" },
  firefox: { clientId: "aruvi-extension-firefox", name: "Aruvi for Firefox" }
} as const

export const BUILT_IN_CLIENTS: ReadonlyArray<{ readonly clientId: string; readonly name: string }> = [
  { clientId: CLI_CLIENT_ID, name: "Aruvi CLI" },
  EXTENSION_CLIENTS.chromium,
  EXTENSION_CLIENTS.firefox
]

export class CurrentUser extends Context.Service<CurrentUser, {
  readonly user: User
  readonly actor: Actor
}>()("aruvi/CurrentUser") {}

export class Authorization extends HttpApiMiddleware.Service<Authorization, {
  provides: CurrentUser
}>()("aruvi/Authorization", {
  error: [Unauthorized, Forbidden]
}) {}
