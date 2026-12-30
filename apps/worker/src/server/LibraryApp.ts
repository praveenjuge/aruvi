import { Ai } from "@aruvi/core/ai/Ai"
import { LibraryApi } from "@aruvi/api/Api"
import { LibraryDatabase } from "@aruvi/core/Database"
import { SafeFetch } from "@aruvi/core/extract/SafeFetch"
import { Storage } from "@aruvi/core/account/Storage"
import { Rules } from "@aruvi/core/rules/Rules"
import { Feeds } from "@aruvi/core/feeds/Feeds"
import { Shares } from "@aruvi/core/shares/Shares"
import { Webhooks } from "@aruvi/core/hooks/Webhooks"
import { Exporter } from "@aruvi/core/export/Export"
import { FileStorage } from "@aruvi/core/files/FileStorage"
import { Files } from "@aruvi/core/files/Files"
import { Importer } from "@aruvi/core/import/Import"
import { JobQueueLive, Jobs } from "@aruvi/core/jobs/Jobs"
import { Chores } from "@aruvi/core/jobs/Chores"
import { Workers } from "@aruvi/core/jobs/Worker"
import { LibraryEvents } from "@aruvi/core/library/Events"
import { Library } from "@aruvi/core/library/Library"
import { PlatformLive } from "@aruvi/core/Platform"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { AuthorizationLive } from "./http/AuthorizationLive.ts"
import { ExportHandlers } from "./http/ExportHandlers.ts"
import { FilesRoute } from "./http/FilesRoute.ts"
import { LibraryHandlers } from "./http/LibraryHandlers.ts"
import { MeHandlers } from "./http/MeHandlers.ts"
import { ApiEtags, ExtensionCors, SecurityHeaders } from "./http/ResponseMiddleware.ts"
import { OpdsRoute } from "./http/OpdsRoute.ts"
import { SharedRoute } from "./http/SharedRoute.ts"
import { Visiting } from "./http/Visiting.ts"
import { McpRoutes } from "./mcp/Mcp.ts"

const ApiRoutes = HttpApiBuilder.layer(LibraryApi).pipe(
  Layer.provide([LibraryHandlers, ExportHandlers, MeHandlers]),
  Layer.provide(AuthorizationLive)
)

/** What a library answers, at one address. Its shared links are the only thing there that knows the address. */
export const LibraryRoutes = Layer.mergeAll(ApiRoutes, FilesRoute, McpRoutes, OpdsRoute, SharedRoute, ApiEtags, ExtensionCors, SecurityHeaders).pipe(
  Layer.provideMerge(Shares.layer),
  Layer.provideMerge(Visiting)
)

/** The library and everything it leans on. */
const LibraryLive = Library.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, Ai.layer))
)

/** The library and its jobs, given an `AppConfig`. They're the same at every address, so none of them knows one. */
export const LibraryServices = Layer.mergeAll(Workers.layer, Chores.layer.pipe(Layer.provideMerge(Importer.layer)), Exporter.layer, Storage.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(Webhooks.layer, Rules.layer, Feeds.layer)),
  Layer.provideMerge(Files.layer),
  Layer.provideMerge(Layer.mergeAll(LibraryLive, SafeFetch.layer, UserSettings.layer, FileStorage.layer)),
  Layer.provideMerge(JobQueueLive),
  Layer.provideMerge(LibraryDatabase),
  Layer.provideMerge(PlatformLive)
)
