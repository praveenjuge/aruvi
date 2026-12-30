import { AccountsApi, Api } from "@aruvi/api/Api"
import { ApiTokens } from "@aruvi/core/account/ApiTokens"
import { InstanceSettings } from "@aruvi/core/account/InstanceSettings"
import { Invites } from "@aruvi/core/account/Invites"
import { OpenSignup } from "@aruvi/core/account/OpenSignup"
import { SetupPassword } from "@aruvi/core/account/SetupPassword"
import { Usage } from "@aruvi/core/account/Usage"
import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { AccountsDatabase } from "@aruvi/core/Database"
import { PlatformLive } from "@aruvi/core/Platform"
import { Secrets } from "@aruvi/core/Secrets"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { HttpApiBuilder, OpenApi } from "effect/http-api"
import { AgentTokens } from "./AgentTokens.ts"
import { Auth } from "./Auth.ts"
import { ConnectedAgents } from "./ConnectedAgents.ts"
import { AccountHandlers } from "./http/AccountHandlers.ts"
import { AdminHandlers } from "./http/AdminHandlers.ts"
import { AuthorizationLive } from "./http/AuthorizationLive.ts"
import { AuthRoutes } from "./http/AuthRoutes.ts"
import { EventsRoute } from "./http/EventsRoute.ts"
import { HealthRoute } from "./http/HealthRoute.ts"
import { ApiEtags, ExtensionCors, SecurityHeaders } from "./http/ResponseMiddleware.ts"
import { SessionHandlers } from "./http/SessionHandlers.ts"
import { SignedIn } from "./http/SignedIn.ts"
import { VisitRoute } from "./http/VisitRoute.ts"
import { Sessions } from "./Sessions.ts"

const ApiRoutes = HttpApiBuilder.layer(AccountsApi).pipe(
  Layer.provide([SessionHandlers, AccountHandlers, AdminHandlers]),
  Layer.provide(AuthorizationLive)
)

/** Describes the whole API, a library's part too. */
const OpenApiRoute = HttpRouter.add("GET", "/api/v1/openapi.json", Effect.sync(() => HttpServerResponse.jsonUnsafe(OpenApi.fromApi(Api))))

/** Sign-in and links, which belong to the one `Address` someone uses Aruvi at. */
export const AddressServices = Layer.mergeAll(ConnectedAgents.layer, Sessions.layer, SignedIn.layer).pipe(
  Layer.provideMerge(AgentTokens.layer),
  Layer.provideMerge(Auth.layer)
)

/** What the accounts answer, at one address. */
export const AccountsRoutes = Layer.mergeAll(ApiRoutes, OpenApiRoute, AuthRoutes, EventsRoute, HealthRoute, VisitRoute, ApiEtags, ExtensionCors, SecurityHeaders).pipe(
  Layer.provideMerge(AddressServices)
)

/** The accounts and what the admin set, given an `AppConfig`. They're the same at every address. */
export const AccountsServices = Layer.mergeAll(AiAdmin.layer, ApiTokens.layer, Invites.layer, OpenSignup.layer, SetupPassword.layer).pipe(
  Layer.provideMerge(Usage.layer),
  Layer.provideMerge(InstanceSettings.layer),
  Layer.provideMerge(AccountsDatabase),
  Layer.provideMerge(Secrets.layer),
  Layer.provideMerge(PlatformLive)
)
