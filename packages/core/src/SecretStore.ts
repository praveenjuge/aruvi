import { Context, type Effect } from "effect"

/** Keeps the install's one secret, apart from the library, so an export of the library doesn't carry it. */
export class SecretStore extends Context.Service<SecretStore, {
  /** The stored secret, or the one `create` makes on the first run. */
  readonly getOrCreate: (create: Effect.Effect<string>) => Effect.Effect<string>
}>()("aruvi/SecretStore") {}
