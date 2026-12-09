import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Authorization } from "./Authorization.ts"
import { Feed, FeedCheck, FeedInput, FeedPatch } from "./domain/Feed.ts"
import { BadRequest, Conflict, NotFound } from "./Errors.ts"

const id = { id: Schema.String }

export class FeedsApi extends HttpApiGroup.make("feeds")
  .add(
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(Feed) })
      .annotate(
        OpenApi.Description,
        "Feeds you follow. Aruvi checks each about once an hour and saves new entries as links, filed in `folderId` and put in Read later when `readLater` is on. Each save is in the activity log under the feed's name and can be undone."
      ),
    HttpApiEndpoint.post("create", "/", { payload: FeedInput, success: FeedCheck, error: [BadRequest, NotFound, Conflict] })
      .annotate(
        OpenApi.Description,
        "Follow an RSS or Atom feed. `url` can be a site's address when the site links to its feed. Its latest three entries are saved now; older ones are skipped. `folder` takes a folder id or a path such as `news/tech`."
      ),
    HttpApiEndpoint.patch("update", "/:id", { params: id, payload: FeedPatch, success: Feed, error: [BadRequest, NotFound] })
      .annotate(OpenApi.Description, "Rename a feed, or change where its new entries go. Parts left out stay as they are."),
    HttpApiEndpoint.delete("delete", "/:id", { params: id, error: NotFound })
      .annotate(OpenApi.Description, "Stop following a feed. Links already saved from it stay."),
    HttpApiEndpoint.post("check", "/:id/check", { params: id, success: FeedCheck, error: NotFound })
      .annotate(OpenApi.Description, "Check a feed now and save its new entries. A failed check is shown in the feed's `lastError`.")
  )
  .middleware(Authorization)
  .prefix("/api/v1/feeds")
{}
