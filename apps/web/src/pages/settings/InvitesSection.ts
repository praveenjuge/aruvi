import { Invite } from "@aruvi/api/AdminApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../../components/Icons.ts"
import { exactTime } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { strings } from "../../strings.ts"
import { secretBox } from "./AccessSections.ts"

const t = strings.admin

class ListInvites extends Query.Service<ListInvites>()("aruvi/ListInvites", {
  success: Schema.Array(Invite),
  staleTime: "1 minute",
  reactivityKeys: () => ["invites"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.invites().pipe(Effect.orDie)
  }))
}

class CreateInvite extends Command.Service<CreateInvite>()("aruvi/CreateInvite", {
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return () =>
      api.admin.createInvite().pipe(
        Effect.tap(() => reactivity.invalidate(["invites"])),
        Effect.map(({ url }): string | null => url),
        Effect.catch(() => Effect.as(changes.notify(strings.errors.generic, "error"), null))
      )
  }))
}

class RevokeInvite extends Command.Service<RevokeInvite>()("aruvi/RevokeInvite", {
  args: { id: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.admin.revokeInvite({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.inviteRevoked)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["invites"]))
      )
  }))
}

const InvitesMessage = UiSchema.TaggedEnum({
  ClickedMake: {},
  Made: { url: Schema.NullOr(Schema.String) },
  ClickedCopy: {},
  ClickedRevoke: { id: Schema.String }
})

/** Invite links: each lets one person make an account, even with sign-ups off, for a week. */
export const InvitesSection = Html.component({
  name: "InvitesSection",
  model: Schema.Struct({ url: Schema.NullOr(Schema.String) }),
  message: InvitesMessage,
  queries: { invites: { query: ListInvites, args: () => ({}) } }
}).make({
  init: () => ({ url: null }),
  update: {
    ClickedMake: ($) => $.evolve({ url: null }).run(CreateInvite.make().pipe(Command.map((url) => InvitesMessage.Made({ url })))),
    Made: ($, { url }) => $.evolve({ url }),
    ClickedCopy: ($) => $.model.url === null ? $ : $.run(CopyText.make({ text: $.model.url, done: strings.settings.copied })),
    ClickedRevoke: ($, { id }) => $.run(RevokeInvite.make({ id }))
  },
  view: (h, model) => {
    const busy = h.isRunning(CreateInvite) || h.isRunning(RevokeInvite)
    return h.section.class("card-section").attr("aria-labelledby", "invites-title").children(
      h.div.class("section-intro").children(h.h2.id("invites-title").children(t.invites), h.p.class("setting-hint").children(t.invitesHint)),
      AsyncResult.isSuccess(h.queries.invites) && h.queries.invites.value.length > 0 &&
        h.ul.class("plain-list").children(h.queries.invites.value.map((invite) =>
          h.li.key(invite.id).class("plain-row").children(
            h.span.class("row-icon").children(icon(h, "link")),
            h.span.class("setting-text").children(
              h.span.class("setting-title").children(t.inviteMade(exactTime(invite.createdAt))),
              h.span.class("setting-hint").children(t.inviteExpires(exactTime(invite.expiresAt)))
            ),
            h.button.class("button", "small", "danger").attrs({ type: "button" })
              .disabled(busy).on("click", InvitesMessage.ClickedRevoke({ id: invite.id })).children(t.revoke)
          )
        )),
      model.url !== null && secretBox(h, model.url, t.inviteShownOnce, InvitesMessage.ClickedCopy()),
      h.div.children(
        h.button.class("button").attr("type", "button").disabled(busy).on("click", InvitesMessage.ClickedMake()).children(icon(h, "plus"), t.makeInvite)
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListInvites.layer, CreateInvite.layer, RevokeInvite.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
