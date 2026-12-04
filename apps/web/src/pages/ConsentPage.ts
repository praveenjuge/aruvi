import { Effect, Layer, Schema } from "effect"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { logo } from "../components/Logo.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { strings } from "../strings.ts"

const t = strings.consent

const AgentInfo = Schema.Struct({
  name: Schema.String,
  host: Schema.NullOr(Schema.String),
  logo: Schema.NullOr(Schema.String)
})

const ConsentMessage = UiSchema.TaggedEnum({
  LoadedClient: { info: AgentInfo },
  FailedLoad: { message: Schema.String },
  ClickedAllow: {},
  ClickedDeny: {},
  Finished: {},
  Failed: { message: Schema.String }
})

/** The agent named by the signed authorize request in the URL. */
class LoadClient extends Command.Service<LoadClient>()("aruvi/LoadConsentClient", { success: ConsentMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return () => {
      const clientId = new URLSearchParams(location.search).get("client_id")
      if (clientId === null) return Effect.succeed(ConsentMessage.FailedLoad({ message: t.missing }))
      return auth.publicClient(clientId).pipe(
        Effect.map((client) => {
          // A Client ID Metadata Document's URL is the identity the person can check.
          const host = (() => {
            try {
              return new URL(clientId).host
            } catch {
              return client?.client_uri ? new URL(client.client_uri).host : null
            }
          })()
          return ConsentMessage.LoadedClient({
            info: { name: client?.client_name ?? host ?? clientId, host, logo: client?.logo_uri ?? null }
          })
        }),
        Effect.catch((error) => Effect.succeed(ConsentMessage.FailedLoad({ message: error.message })))
      )
    }
  }))
}

class Decide extends Command.Service<Decide>()("aruvi/DecideConsent", {
  args: { accept: Schema.Boolean },
  success: ConsentMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    // The response redirects back to the agent, and the auth client follows it.
    return ({ accept }) =>
      auth.consent(accept).pipe(
        Effect.as(ConsentMessage.Finished()),
        Effect.catch((error) => Effect.succeed(ConsentMessage.Failed({ message: error.message })))
      )
  }))
}

export const ConsentPage = Html.component({
  name: "ConsentPage",
  props: Schema.Struct({ userName: Schema.String }),
  model: Schema.Struct({
    info: Schema.NullOr(AgentInfo),
    error: Schema.NullOr(Schema.String),
    done: Schema.Boolean
  }),
  message: ConsentMessage
}).make({
  init: ($) => $.set({ info: null, error: null, done: false }).run(LoadClient.make()),
  update: {
    LoadedClient: ($, { info }) => $.evolve({ info }),
    FailedLoad: ($, { message }) => $.evolve({ error: message }),
    ClickedAllow: ($) => $.evolve({ error: null }).run(Decide.make({ accept: true })),
    ClickedDeny: ($) => $.evolve({ error: null }).run(Decide.make({ accept: false })),
    Finished: ($) => $.evolve({ done: true }),
    Failed: ($, { message }) => $.evolve({ error: message })
  },
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const busy = h.isRunning(Decide)
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card", "consent").children(
        logo(h),
        model.info === null
          ? model.error === null
            ? h.p.class("muted").attr("aria-busy", "true").children(strings.loading)
            : h.p.class("notice", "error").attr("role", "alert").children(model.error)
          : [
            h.header(
              model.info.logo !== null &&
                h.img.class("agent-logo").attrs({ src: model.info.logo, alt: "", width: "48", height: "48", referrerpolicy: "no-referrer" }),
              h.h1(t.ask(model.info.name)),
              model.info.host !== null && h.p.class("muted").children(t.from(model.info.host))
            ),
            h.ul.class("consent-list").children(
              h.li(t.can.read),
              h.li(t.can.change),
              h.li(t.can.log)
            ),
            h.p.class("muted").children(t.signedInAs(h.props.userName)),
            model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
            model.done
              ? h.p.attr("role", "status").children(t.returning)
              : h.div.class("consent-actions").children(
                h.button.class("button").attr("type", "button").disabled(busy).on("click", ConsentMessage.ClickedDeny()).children(t.deny),
                h.button.class("button", "primary").attr("type", "button").disabled(busy).on("click", ConsentMessage.ClickedAllow()).children(t.allow)
              )
          ]
      )
    )
  }
}).pipe(Component.provide(Layer.mergeAll(LoadClient.layer, Decide.layer).pipe(Layer.provide(AuthClient.layer))))
