import { Ai } from "@aruvi/core/ai/Ai"
import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { AiSettings } from "@aruvi/core/ai/AiSettings"
import { Api } from "@aruvi/api/Api"
import { DatabaseLive } from "@aruvi/core/Database"
import { SafeFetch } from "@aruvi/core/extract/SafeFetch"
import { ApiTokens } from "@aruvi/core/account/ApiTokens"
import { Invites } from "@aruvi/core/account/Invites"
import { SetupPassword } from "@aruvi/core/account/SetupPassword"
import { Storage } from "@aruvi/core/account/Storage"
import { Rules } from "@aruvi/core/rules/Rules"
import { Feeds } from "@aruvi/core/feeds/Feeds"
import { Shares } from "@aruvi/core/shares/Shares"
import { Webhooks } from "@aruvi/core/hooks/Webhooks"
import { Exporter } from "@aruvi/core/export/Export"
import { FileStorage } from "@aruvi/core/files/FileStorage"
import { Files } from "@aruvi/core/files/Files"
import { Importer } from "@aruvi/core/import/Import"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { JobQueueLive, Jobs } from "@aruvi/core/jobs/Jobs"
import { Chores } from "@aruvi/core/jobs/Chores"
import { WorkerLive } from "@aruvi/core/jobs/Worker"
import { LibraryEvents } from "@aruvi/core/library/Events"
import { Library } from "@aruvi/core/library/Library"
import { PlatformLive } from "@aruvi/core/Platform"
import { Secrets } from "@aruvi/core/Secrets"
import { SecurityLog } from "@aruvi/core/account/SecurityLog"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Layer } from "effect"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { AgentTokens } from "./AgentTokens.ts"
import { ConnectedAgents } from "./ConnectedAgents.ts"
import { Sessions } from "./Sessions.ts"
import { Auth } from "./Auth.ts"
import { AdminHandlers } from "./http/AdminHandlers.ts"
import { AuthorizationLive } from "./http/AuthorizationLive.ts"
import { AuthRoutes } from "./http/AuthRoutes.ts"
import { EventsRoute } from "./http/EventsRoute.ts"
import { ExportHandlers } from "./http/ExportHandlers.ts"
import { FilesRoute } from "./http/FilesRoute.ts"
import { HealthRoute } from "./http/HealthRoute.ts"
import { LibraryHandlers } from "./http/LibraryHandlers.ts"
import { MeHandlers } from "./http/MeHandlers.ts"
import { ApiEtags, ExtensionCors, SecurityHeaders } from "./http/ResponseMiddleware.ts"
import { SessionHandlers } from "./http/SessionHandlers.ts"
import { OpdsRoute } from "./http/OpdsRoute.ts"
import { SharedRoute } from "./http/SharedRoute.ts"
import { McpRoutes } from "./mcp/Mcp.ts"

const ApiRoutes = HttpApiBuilder.layer(Api, { openapiPath: "/api/v1/openapi.json" }).pipe(
  Layer.provide([SessionHandlers, LibraryHandlers, ExportHandlers, MeHandlers, AdminHandlers]),
  Layer.provide(AuthorizationLive)
)

const DocsRoute = HttpApiScalar.layer(Api, { path: "/api/v1/docs" })

/** Every HTTP route but the web app's own files. Whoever serves them compresses the answers, as Cloudflare does by itself. */
export const ServerRoutes = Layer.mergeAll(ApiRoutes, DocsRoute, AuthRoutes, EventsRoute, FilesRoute, HealthRoute, McpRoutes, OpdsRoute, SharedRoute, ApiEtags, ExtensionCors, SecurityHeaders)

/** The library and everything it leans on. */
const LibraryLive = Library.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, AiSettings.layer, Ai.layer))
)

/** The library and its jobs, given an `AppConfig`. They're the same at every address, so none of them knows one. */
export const CoreServices = Layer.mergeAll(WorkerLive.pipe(Layer.provideMerge(Chores.layer), Layer.provideMerge(Importer.layer)), Exporter.layer, AiAdmin.layer, Storage.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(Webhooks.layer, ApiTokens.layer, Rules.layer, Feeds.layer)),
  Layer.provideMerge(Files.layer),
  Layer.provideMerge(Layer.mergeAll(LibraryLive, SafeFetch.layer, UserSettings.layer, FileStorage.layer)),
  Layer.provideMerge(Layer.mergeAll(InstanceSettings.layer, SecurityLog.layer, Invites.layer, SetupPassword.layer)),
  Layer.provideMerge(JobQueueLive),
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(Secrets.layer),
  Layer.provideMerge(PlatformLive)
)

/** Sign-in and links, which belong to the one `Address` someone uses Aruvi at. */
export const AddressServices = Layer.mergeAll(ConnectedAgents.layer, Sessions.layer, Shares.layer).pipe(
  Layer.provideMerge(AgentTokens.layer),
  Layer.provideMerge(Auth.layer)
)
