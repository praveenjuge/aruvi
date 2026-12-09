import { Feed, Share, ShareKind } from "@aruvi/api/domain/Feed"
import { Effect, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Query } from "effect/ui"
import { strings } from "../strings.ts"
import { ApiClient } from "./ApiClient.ts"
import { ChangeLog } from "./ChangeLog.ts"

const t = strings.shareLinks
const f = strings.feeds

/** Shared links that work, every one or those for one item, folder or tag. */
export class ListShares extends Query.Service<ListShares>()("aruvi/ListShares", {
  args: { kind: Schema.NullOr(ShareKind), target: Schema.NullOr(Schema.String) },
  success: Schema.Array(Share),
  staleTime: "30 seconds",
  reactivityKeys: () => ["shares"]
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ kind, target }) {
    const api = yield* ApiClient
    return yield* api.me.shares({ query: kind === null || target === null ? {} : { kind, target } }).pipe(Effect.orDie)
  }))
}

/** Makes a shared link and copies it. */
export class CreateShare extends Command.Service<CreateShare>()("aruvi/CreateShare", {
  args: { kind: ShareKind, target: Schema.String, days: Schema.NullOr(Schema.Finite) }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ kind, target, days }) =>
      api.me.createShare({ payload: { kind, target, ...(days === null ? {} : { days }) } }).pipe(
        Effect.tap((share) =>
          Effect.tryPromise(() => navigator.clipboard.writeText(share.url)).pipe(
            Effect.andThen(changes.notify(t.copied)),
            Effect.ignore
          )
        ),
        Effect.asVoid,
        Effect.catch((error: { readonly message?: string }) => changes.notify(error.message ?? strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["shares"]))
      )
  }))
}

/** Turns a shared link off for good. */
export class DeleteShare extends Command.Service<DeleteShare>()("aruvi/DeleteShare", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.me.deleteShare({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.stopped)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["shares"]))
      )
  }))
}

export class ListFeeds extends Query.Service<ListFeeds>()("aruvi/ListFeeds", {
  success: Schema.Array(Feed),
  staleTime: "30 seconds",
  reactivityKeys: () => ["feeds", "items"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.feeds.list().pipe(Effect.orDie)
  }))
}

/** Follows a feed. Fails with the message to show, or succeeds with `null`. */
export class FollowFeed extends Command.Service<FollowFeed>()("aruvi/FollowFeed", {
  args: { url: Schema.String, folder: Schema.NullOr(Schema.String), readLater: Schema.Boolean },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ url, folder, readLater }) =>
      api.feeds.create({ payload: { url, folder, readLater } }).pipe(
        Effect.tap(({ feed, saved }) => changes.notify(f.followed(feed.title, saved))),
        Effect.tap(() => reactivity.invalidate(["feeds", "items", "activity"])),
        Effect.as(null),
        Effect.catch((error: { readonly message?: string }) => Effect.succeed(error.message ?? strings.errors.generic))
      )
  }))
}

export class CheckFeed extends Command.Service<CheckFeed>()("aruvi/CheckFeed", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.feeds.check({ params: { id } }).pipe(
        Effect.flatMap(({ feed, saved }) =>
          feed.lastError === null ? changes.notify(f.checked(saved)) : changes.notify(f.failed(feed.lastError), "error")
        ),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["feeds", "items", "activity"]))
      )
  }))
}

export class UnfollowFeed extends Command.Service<UnfollowFeed>()("aruvi/UnfollowFeed", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.feeds.delete({ params: { id } }).pipe(
        Effect.andThen(changes.notify(f.unfollowed)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["feeds"]))
      )
  }))
}
