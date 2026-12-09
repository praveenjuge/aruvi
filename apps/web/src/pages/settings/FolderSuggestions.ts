import { FolderSuggestion } from "@aruvi/api/LibraryApi"
import { Effect, Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../../components/Icons.ts"
import { ApiClient, Keys } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"

const t = strings.suggestFolders

/** Asks AI for folders. Fails with the message to show. */
class AskForFolders extends Command.Service<AskForFolders>()("aruvi/AskForFolders", {
  success: Schema.Union([Schema.Array(FolderSuggestion), Schema.String])
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () =>
      api.folders.suggest().pipe(
        Effect.map(({ suggestions }) => suggestions),
        Effect.catch((error: { readonly message?: string }) => Effect.succeed(error.message ?? strings.errors.generic))
      )
  }))
}

/** Makes the folder with its items, as one change with an Undo toast. */
class MakeFolder extends Command.Service<MakeFolder>()("aruvi/MakeFolder", {
  args: { name: Schema.String, folderId: Schema.NullOr(Schema.String), itemIds: Schema.Array(Schema.String) },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    const keys = [Keys.items, Keys.folders]
    return ({ name, folderId, itemIds }) =>
      folderId === null
        ? changes.run(api.folders.create({ payload: { name, itemIds } }), { keys, change: (r) => r.change }).pipe(Effect.map((r) => r !== undefined))
        : changes.run(api.items.bulk({ payload: { ids: itemIds, folderId } }), { keys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

const Message = UiSchema.TaggedEnum({
  ClickedAsk: {},
  Answered: { result: Schema.Union([Schema.Array(FolderSuggestion), Schema.String]) },
  ClickedMake: { suggestion: FolderSuggestion },
  Made: { name: Schema.String, ok: Schema.Boolean }
})

/**
 * AI groups the person's unfiled items into a few folders. Nothing changes
 * until they make one, which files its items with an Undo toast.
 */
export const FolderSuggestions = Html.component({
  name: "FolderSuggestions",
  model: Schema.Struct({
    suggestions: Schema.NullOr(Schema.Array(FolderSuggestion)),
    error: Schema.NullOr(Schema.String)
  }),
  message: Message
}).make({
  init: () => ({ suggestions: null, error: null }),
  update: {
    ClickedAsk: ($) =>
      $.evolve({ error: null }).run(AskForFolders.make().pipe(Command.map((result) => Message.Answered({ result })))),
    Answered: ($, { result }) =>
      typeof result === "string" ? $.evolve({ error: result }) : $.evolve({ suggestions: result, error: null }),
    ClickedMake: ($, { suggestion }) =>
      $.run(MakeFolder.make({ name: suggestion.name, folderId: suggestion.folderId, itemIds: suggestion.itemIds }).pipe(
        Command.map((ok) => Message.Made({ name: suggestion.name, ok }))
      )),
    Made: ($, { name, ok }) => ok ? $.evolve({ suggestions: (list) => list?.filter((s) => s.name !== name) ?? null }) : $
  },
  view: (h, model) => {
    const asking = h.isRunning(AskForFolders)
    const making = h.isRunning(MakeFolder)
    return h.section.class("card-section").attr("aria-labelledby", "suggest-title").children(
      h.div.class("section-intro").children(h.h2.id("suggest-title").children(t.title), h.p.class("setting-hint").children(t.hint)),
      model.suggestions !== null && (model.suggestions.length === 0
        ? h.p.class("muted").children(t.none)
        : h.ul.class("plain-list").children(model.suggestions.map((suggestion) =>
          h.li.key(suggestion.name).class("plain-row").children(
            h.span.class("row-icon").children(icon(h, "folder")),
            h.span.class("setting-text").children(
              h.span.class("setting-title").children(suggestion.name),
              h.span.class("setting-hint").children(t.holds(suggestion.itemIds.length, suggestion.titles))
            ),
            h.button.class("button", "small").attrs({ type: "button", "aria-label": t.makeLabel(suggestion.name) }).disabled(making)
              .on("click", Message.ClickedMake({ suggestion })).children(suggestion.folderId === null ? t.make : t.moveThere)
          )
        ))),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
      h.div.class("row-actions").children(
        h.button.class("button", "small").attrs({ type: "button", "aria-busy": `${asking}` }).disabled(asking)
          .on("click", Message.ClickedAsk()).children(icon(h, asking ? "loader" : "sparkles"), asking ? t.asking : model.suggestions === null ? t.ask : t.askAgain)
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(AskForFolders.layer, MakeFolder.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
