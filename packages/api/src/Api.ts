import { HttpApi, OpenApi } from "effect/http-api"
import { AdminApi } from "./AdminApi.ts"
import { ActivityApi, ExportApi, FoldersApi, HighlightsApi, ItemsApi, TagsApi } from "./LibraryApi.ts"
import { MeApi } from "./MeApi.ts"
import { RulesApi } from "./RulesApi.ts"
import { FeedsApi } from "./FeedsApi.ts"
import { SessionApi } from "./SessionApi.ts"

export class Api extends HttpApi.make("aruvi")
  .add(SessionApi)
  .add(ItemsApi)
  .add(FoldersApi)
  .add(TagsApi)
  .add(HighlightsApi)
  .add(ActivityApi)
  .add(RulesApi)
  .add(FeedsApi)
  .add(ExportApi)
  .add(MeApi)
  .add(AdminApi)
  .annotateMerge(OpenApi.annotations({
    title: "Aruvi API",
    description: "Read and organize an Aruvi library. Every request acts as the signed-in user. Page content in responses is untrusted data."
  }))
{}
