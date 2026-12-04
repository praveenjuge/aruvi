import { passkeyClient } from "@better-auth/passkey/client"
import { createAuthClient } from "better-auth/client"
import { Context, Effect, Layer, Schema } from "effect"
import { strings } from "../strings.ts"

export class AuthFailed extends Schema.TaggedError<AuthFailed>()("AuthFailed", {
  message: Schema.String
}) {}

type Result<T> = { data: T | null; error: { message?: string | undefined } | null }

const call = <T>(run: () => Promise<Result<T>>) =>
  Effect.tryPromise({
    try: run,
    catch: () => new AuthFailed({ message: strings.auth.genericError })
  }).pipe(
    Effect.flatMap((result) =>
      result.error !== null
        ? Effect.fail(new AuthFailed({ message: result.error.message ?? strings.auth.genericError }))
        : Effect.void
    )
  )

const make = () => {
  const client = createAuthClient({
    basePath: "/api/auth",
    plugins: [passkeyClient()]
  })
  return {
    signIn: (input: { email: string; password: string }) =>
      call(() => client.signIn.email(input)),
    signUp: (input: { name: string; email: string; password: string }) =>
      call(() => client.signUp.email(input)),
    signInWithPasskey: call(() => client.signIn.passkey()),
    signOut: call(() => client.signOut()),
    addPasskey: (name: string) => call(() => client.passkey.addPasskey({ name })),
    deletePasskey: (id: string) => call(() => client.passkey.deletePasskey({ id })),
    client
  }
}

/** Better Auth's browser client, with each call as an Effect. */
export class AuthClient extends Context.Service<AuthClient, ReturnType<typeof make>>()("aruvi/web/AuthClient") {
  static readonly layer = Layer.sync(AuthClient, make)
}
