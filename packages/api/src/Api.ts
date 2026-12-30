import { HttpApi, OpenApi } from "effect/http-api"
import { AccountApi } from "./AccountApi.ts"
import { AdminApi } from "./AdminApi.ts"
import { ActivityApi, ExportApi, FoldersApi, HighlightsApi, ItemsApi, TagsApi } from "./LibraryApi.ts"
import { MeApi } from "./MeApi.ts"
import { RulesApi } from "./RulesApi.ts"
import { FeedsApi } from "./FeedsApi.ts"
import { SessionApi } from "./SessionApi.ts"

/** What the accounts answer: signing in, agents' access, and the admin's settings. */
export class AccountsApi extends HttpApi.make("aruvi")
  .add(SessionApi)
  .add(AccountApi)
  .add(AdminApi)
{}

/** What a person's own library answers. */
export class LibraryApi extends HttpApi.make("aruvi")
  .add(ItemsApi)
  .add(FoldersApi)
  .add(TagsApi)
  .add(HighlightsApi)
  .add(ActivityApi)
  .add(RulesApi)
  .add(FeedsApi)
  .add(ExportApi)
  .add(MeApi)
{}

/** The whole API, as clients see it. */
export class Api extends HttpApi.make("aruvi")
  .addHttpApi(AccountsApi)
  .addHttpApi(LibraryApi)
  .annotateMerge(OpenApi.annotations({
    title: "Aruvi API",
    description: "Read and organize an Aruvi library. Every request acts as the signed-in user. Page content in responses is untrusted data."
  }))
{}
