import { ActivityPage } from "@aruvi/api/LibraryApi"
import { ConnectedAgent } from "@aruvi/api/AccountApi"
import { Folder, Item, ItemDetail, ItemPage, ItemSort, ItemState, TagCleanup, TagSummary } from "@aruvi/api/domain/Item"
import { StorageUsage } from "@aruvi/api/domain/Storage"
import { UserSettingsData } from "@aruvi/api/domain/UserSettings"
import { Effect, Option, Schema } from "effect"
import { Query } from "effect/ui"
import { ApiClient, Keys } from "./ApiClient.ts"

const pageSize = 60

/** The library, newest first or in the view's order, or matches for a search, a page at a time. */
export class SearchItems extends Query.InfiniteService<SearchItems>()("aruvi/SearchItems", {
  args: { q: Schema.String, folder: Schema.NullOr(Schema.String), state: ItemState, sort: Schema.NullOr(ItemSort) },
  // Each page says which search it answers, so the library can tell a page
  // for older words from one for what's typed now.
  page: Schema.Struct({ ...ItemPage.fields, q: Schema.String }),
  items: (page) => page.items,
  key: (item) => item.id,
  cursor: Schema.Finite,
  next: (last) => Option.fromNullishOr(last.nextOffset),
  staleTime: "1 minute",
  reactivityKeys: () => [Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ q, folder, state, sort }, cursor) {
    const api = yield* ApiClient
    return yield* api.items.search({
      query: {
        q,
        state,
        ...(sort === null ? {} : { sort }),
        offset: Option.getOrElse(cursor, () => 0),
        limit: pageSize,
        ...(folder === null ? {} : { folder })
      }
    }).pipe(Effect.map((page) => ({ ...page, q })), Effect.orDie)
  }))
}

const LoadError = Schema.Struct({ notFound: Schema.Boolean })

export class GetItem extends Query.Service<GetItem>()("aruvi/GetItem", {
  args: { id: Schema.String },
  success: ItemDetail,
  error: LoadError,
  staleTime: "1 minute",
  reactivityKeys: ({ id }) => [Keys.items, `item:${id}`]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ id }) {
    const api = yield* ApiClient
    return yield* api.items.get({ params: { id } }).pipe(
      Effect.mapError((error) => ({ notFound: error._tag === "NotFound" }))
    )
  }))
}

/** A few items about the same thing as one item. */
export class RelatedItems extends Query.Service<RelatedItems>()("aruvi/RelatedItems", {
  args: { id: Schema.String },
  success: Schema.Array(Item),
  staleTime: "5 minutes",
  reactivityKeys: ({ id }) => [Keys.items, `item:${id}`]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ id }) {
    const api = yield* ApiClient
    return yield* api.items.related({ params: { id }, query: {} }).pipe(Effect.orElseSucceed(() => []))
  }))
}

export class ListFolders extends Query.Service<ListFolders>()("aruvi/ListFolders", {
  success: Schema.Array(Folder),
  staleTime: "5 minutes",
  reactivityKeys: () => [Keys.folders, Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.folders.list().pipe(Effect.orDie)
  }))
}

export class ListTags extends Query.Service<ListTags>()("aruvi/ListTags", {
  success: Schema.Array(TagSummary),
  staleTime: "5 minutes",
  reactivityKeys: () => [Keys.tags, Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.tags.list().pipe(Effect.orDie)
  }))
}

/** Tags that look alike and tags on one item, for tidying. */
export class GetTagCleanup extends Query.Service<GetTagCleanup>()("aruvi/GetTagCleanup", {
  success: TagCleanup,
  staleTime: "5 minutes",
  reactivityKeys: () => [Keys.tags, Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.tags.cleanup().pipe(Effect.orDie)
  }))
}

export class ListActivity extends Query.InfiniteService<ListActivity>()("aruvi/ListActivity", {
  page: ActivityPage,
  items: (page) => page.entries,
  key: (entry) => entry.id,
  cursor: Schema.Finite,
  next: (last) => Option.fromNullishOr(last.nextOffset),
  staleTime: "30 seconds",
  reactivityKeys: () => [Keys.activity, Keys.items, Keys.folders]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*(_, cursor) {
    const api = yield* ApiClient
    return yield* api.activity.list({ query: { offset: Option.getOrElse(cursor, () => 0), limit: 50 } }).pipe(Effect.orDie)
  }))
}

export class GetSettings extends Query.Service<GetSettings>()("aruvi/GetSettings", {
  success: UserSettingsData,
  staleTime: "10 minutes",
  reactivityKeys: () => [Keys.settings]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.me.settings().pipe(Effect.orDie)
  }))
}

/** The first few matches for the command palette. */
export class QuickSearch extends Query.Service<QuickSearch>()("aruvi/QuickSearch", {
  args: { q: Schema.String },
  success: ItemPage,
  staleTime: "30 seconds",
  reactivityKeys: () => [Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ q }) {
    const api = yield* ApiClient
    return yield* api.items.search({ query: { q, limit: 8 } }).pipe(Effect.orDie)
  }))
}

/** The item already saved at a web address, or `null`, so a save can say so first. */
export class FindLink extends Query.Service<FindLink>()("aruvi/FindLink", {
  args: { url: Schema.String },
  success: Schema.NullOr(Item),
  staleTime: "30 seconds",
  reactivityKeys: () => [Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ url }) {
    const api = yield* ApiClient
    return yield* api.items.findLink({ query: { url } }).pipe(
      Effect.map((found) => found.item),
      Effect.catchTag("BadRequest", () => Effect.succeed(null)),
      Effect.orDie
    )
  }))
}

export class ListAgents extends Query.Service<ListAgents>()("aruvi/ListAgents", {
  success: Schema.Array(ConnectedAgent),
  staleTime: "30 seconds",
  reactivityKeys: () => ["agents"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.account.agents().pipe(Effect.orDie)
  }))
}

/** How much room the library takes. Saving or deleting changes it. */
export class GetStorage extends Query.Service<GetStorage>()("aruvi/GetStorage", {
  success: StorageUsage,
  staleTime: "1 minute",
  reactivityKeys: () => [Keys.items]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.me.storage().pipe(Effect.orDie)
  }))
}
