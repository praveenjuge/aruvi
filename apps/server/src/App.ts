import { Api } from "@aruvi/core/api/Api"
import { DatabaseLive } from "@aruvi/core/Database"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { JobQueueLive } from "@aruvi/core/JobQueue"
import { Layer } from "effect"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { Auth } from "./Auth.ts"
import { AdminHandlers } from "./http/AdminHandlers.ts"
import { AuthorizationLive } from "./http/AuthorizationLive.ts"
import { AuthRoutes } from "./http/AuthRoutes.ts"
import { ProxyHeaders } from "./http/ProxyHeaders.ts"
import { SessionHandlers } from "./http/SessionHandlers.ts"
import { WebRoutes } from "./http/WebRoutes.ts"

const ApiRoutes = HttpApiBuilder.layer(Api, { openapiPath: "/api/v1/openapi.json" }).pipe(
  Layer.provide([SessionHandlers, AdminHandlers]),
  Layer.provide(AuthorizationLive)
)

const DocsRoute = HttpApiScalar.layer(Api, { path: "/api/v1/docs" })

/** Every HTTP route Aruvi serves. */
export const Routes = Layer.mergeAll(ApiRoutes, DocsRoute, AuthRoutes, WebRoutes, ProxyHeaders)

/** The services behind the routes, given an `AppConfig`. */
export const Services = Layer.mergeAll(Auth.layer, JobQueueLive).pipe(
  Layer.provideMerge(InstanceSettings.layer),
  Layer.provideMerge(DatabaseLive)
)
