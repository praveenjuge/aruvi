import { oauthDeviceAuthorizationClient, oauthProviderClient } from "@better-auth/oauth-provider/client"
import { createAuthClient } from "better-auth/client"
import { twoFactorClient } from "better-auth/client/plugins"
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { strings } from "../strings.ts"

class AuthFailed extends Schema.TaggedError<AuthFailed>()("AuthFailed", {
  message: Schema.String
}) {}

type Result<T> = { data: T | null; error: object | null }

const messageOf = (error: object) => {
  const { message, error_description } = error as { message?: unknown; error_description?: unknown }
  return typeof message === "string" ? message : typeof error_description === "string" ? error_description : strings.auth.genericError
}

/**
 * Runs a Better Auth call. When it continues an OAuth sign-in, the response
 * says to redirect and the client follows it, so callers mustn't navigate.
 */
const call = <T>(run: () => Promise<Result<T>>) =>
  Effect.tryPromise({
    try: run,
    catch: () => new AuthFailed({ message: strings.auth.genericError })
  }).pipe(
    Effect.flatMap((result) =>
      result.error !== null
        ? Effect.fail(new AuthFailed({ message: messageOf(result.error) }))
        : Effect.succeed({
          data: result.data,
          redirecting: (result.data as { redirect?: unknown } | null)?.redirect === true
        })
    )
  )

const make = () => {
  const client = createAuthClient({
    basePath: "/api/auth",
    plugins: [oauthProviderClient(), oauthDeviceAuthorizationClient(), twoFactorClient()]
  })
  return {
    // Passwords stay redacted until they're handed to Better Auth.
    // With two-step sign-in on, the password alone answers `needsCode` and no session yet.
    signIn: ({ email, password }: { email: string; password: Redacted.Redacted<string> }) =>
      call(() => client.signIn.email({ email, password: Redacted.value(password) })).pipe(
        Effect.map((result) => ({ ...result, needsCode: (result.data as { twoFactorRedirect?: unknown } | null)?.twoFactorRedirect === true }))
      ),
    // Aruvi doesn't ask for a name; the server fills in Better Auth's required one.
    signUp: ({ email, password, invite, setupPassword }: {
      email: string
      password: Redacted.Redacted<string>
      invite: string | null
      /** Proves the first account is the owner's. */
      setupPassword: Redacted.Redacted<string> | null
    }) =>
      call(() =>
        client.signUp.email(
          { name: "", email, password: Redacted.value(password), ...(setupPassword === null ? {} : { setupPassword: Redacted.value(setupPassword) }) },
          invite === null ? undefined : { headers: { "x-aruvi-invite": invite } }
        )
      ),
    /** Chooses a new password with a reset link's token. */
    resetPassword: ({ token, password }: { token: string; password: Redacted.Redacted<string> }) =>
      call(() => client.resetPassword({ token, newPassword: Redacted.value(password) })),
    /** The setup password answers with a token to reset the owner's own password. */
    resetOwner: (setupPassword: Redacted.Redacted<string>) =>
      call(() => client.$fetch<{ token: string }>("/reset-owner", { method: "POST", body: { setupPassword: Redacted.value(setupPassword) } })).pipe(
        Effect.map(({ data }) => (data as { token: string }).token)
      ),
    /** The second step of signing in: a 6-digit code from the app, or a backup code. */
    verifyCode: (code: string) => {
      const clean = code.replace(/\s/g, "")
      return /^\d{6}$/.test(clean)
        ? call(() => client.twoFactor.verifyTotp({ code: clean }))
        : call(() => client.twoFactor.verifyBackupCode({ code: clean }))
    },
    /** Starts two-step sign-in: the app's secret and backup codes. It's on once a code from the app is checked. */
    enableTwoStep: (password: Redacted.Redacted<string>) =>
      call(() => client.twoFactor.enable({ password: Redacted.value(password) })).pipe(
        Effect.map(({ data }) => data as { totpURI: string; backupCodes: Array<string> })
      ),
    confirmTwoStep: (code: string) => call(() => client.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") })),
    disableTwoStep: (password: Redacted.Redacted<string>) => call(() => client.twoFactor.disable({ password: Redacted.value(password) })),
    newBackupCodes: (password: Redacted.Redacted<string>) =>
      call(() => client.twoFactor.generateBackupCodes({ password: Redacted.value(password) })).pipe(
        Effect.map(({ data }) => (data as { backupCodes: Array<string> }).backupCodes)
      ),
    // Read later kept for offline goes with the sign-in.
    signOut: call(() => client.signOut()).pipe(
      Effect.tap(() => Effect.sync(() => navigator.serviceWorker?.controller?.postMessage({ type: "signed-out" })))
    ),
    /** Accepts or denies an OAuth client's request. The response redirects back to the agent. */
    consent: (accept: boolean) => call(() => client.oauth2.consent({ accept })),
    publicClient: (clientId: string) =>
      call(() => client.oauth2.publicClient({ query: { client_id: clientId } })).pipe(
        Effect.map(({ data }) => data as { client_id: string; client_name?: string; client_uri?: string; logo_uri?: string } | null)
      ),
    /** Claims a device code for the signed-in person and returns what it asks for. */
    lookupDevice: (userCode: string) =>
      call(() => client.device({ query: { user_code: userCode } })).pipe(
        Effect.map(({ data }) => data as { user_code: string; status: string; client_id?: string; scope?: string } | null)
      ),
    approveDevice: (userCode: string) => call(() => client.device.approve({ userCode })),
    denyDevice: (userCode: string) => call(() => client.device.deny({ userCode })),
    /** Deletes the account and its whole library after checking the password. */
    deleteAccount: (password: Redacted.Redacted<string>) => call(() => client.deleteUser({ password: Redacted.value(password) })),
    client
  }
}

/** Better Auth's browser client, with each call as an Effect. */
export class AuthClient extends Context.Service<AuthClient, ReturnType<typeof make>>()("aruvi/web/AuthClient") {
  static readonly layer = Layer.sync(AuthClient, make)
}
