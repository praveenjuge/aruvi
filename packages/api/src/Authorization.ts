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

/** The id of the person, when it's them who asks. */
export class Themselves extends Context.Service<Themselves, string>()("aruvi/Themselves") {}

/** Keeps out tokens and agents. Goes before `Authorization`, which then runs first. */
export class OnlyThemselves extends HttpApiMiddleware.Service<OnlyThemselves, {
  provides: Themselves
  requires: CurrentUser
}>()("aruvi/OnlyThemselves", { error: Forbidden }) {}

/**
 * Keeps agents from deleting anything for good, whatever they were told by a page they read.
 * The person can, with a token they made or the CLI too, which asks them first.
 */
export class MayDeleteForGood extends HttpApiMiddleware.Service<MayDeleteForGood, {
  requires: CurrentUser
}>()("aruvi/MayDeleteForGood", { error: Forbidden }) {}

/** Keeps out everyone but the admin themselves: their tokens and agents only reach their library. */
export class OnlyAdmin extends HttpApiMiddleware.Service<OnlyAdmin, {
  provides: Themselves
  requires: CurrentUser
}>()("aruvi/OnlyAdmin", { error: Forbidden }) {}
