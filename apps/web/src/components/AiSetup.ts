import { AiSetup as AiSetupSchema, type AiSetupInput, InstanceAi, MyAi } from "@aruvi/core/domain/AiSettings"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ApiClient } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

const t = strings.ai

const Scope = Schema.Literals(["instance", "me"])
type Scope = typeof Scope.Type
const Provider = Schema.Literals(["openai", "anthropic", "openai-compatible"])
const EmbeddingProvider = Schema.Literals(["openai", "openai-compatible"])
const JobName = Schema.Literals(["summaries", "tags", "captions", "embeddings"])

const failureMessage = (error: unknown) =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === "BadRequest" && "message" in error
    ? String(error.message)
    : strings.errors.generic

class GetInstanceAi extends Query.Service<GetInstanceAi>()("aruvi/GetInstanceAi", {
  success: InstanceAi,
  staleTime: "10 seconds",
  reactivityKeys: () => ["ai"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.ai().pipe(Effect.orDie)
  }))
}

class GetMyAi extends Query.Service<GetMyAi>()("aruvi/GetMyAi", {
  success: MyAi,
  staleTime: "1 minute",
  reactivityKeys: () => ["ai"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.me.ai().pipe(Effect.orDie)
  }))
}

const AiMessage = UiSchema.TaggedEnum({
  ClickedChange: { setup: Schema.NullOr(AiSetupSchema) },
  ClickedCancel: {},
  PickedProvider: { value: Provider },
  UpdatedField: { field: Schema.Literals(["baseUrl", "chatModel", "apiKey", "embeddingBaseUrl", "embeddingModel", "embeddingApiKey"]), value: Schema.String },
  ToggledEmbedding: { on: Schema.Boolean },
  PickedEmbeddingProvider: { value: EmbeddingProvider },
  Submitted: {},
  ClickedRemove: {},
  ToggledJob: { job: JobName, on: Schema.Boolean },
  ClickedBackfill: {},
  Finished: { error: Schema.NullOr(Schema.String) }
})

/** Saves a setup after the server checked it with the provider. */
class SaveAi extends Command.Service<SaveAi>()("aruvi/SaveAi", {
  args: { scope: Scope, input: Schema.Any },
  success: AiMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ scope, input }) => {
      const payload = input as AiSetupInput
      const call: Effect.Effect<unknown, unknown> = scope === "instance" ? api.admin.setAi({ payload }) : api.me.setAi({ payload })
      return call.pipe(
        Effect.andThen(reactivity.invalidate(["ai"])),
        Effect.match({ onSuccess: () => AiMessage.Finished({ error: null }), onFailure: (error) => AiMessage.Finished({ error: failureMessage(error) }) })
      )
    }
  }))
}

class ChangeAi extends Command.Service<ChangeAi>()("aruvi/ChangeAi", {
  args: {
    action: Schema.Literals(["remove", "jobs", "backfill"]),
    scope: Scope,
    jobs: Schema.optional(Schema.Record(Schema.String, Schema.Boolean))
  },
  success: AiMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ action, scope, jobs }) => {
      const call: Effect.Effect<unknown, unknown> = action === "remove"
        ? scope === "instance" ? api.admin.clearAi() : api.me.clearAi()
        : action === "jobs"
        ? api.admin.setAiJobs({ payload: jobs ?? {} })
        : api.admin.backfillAi()
      return call.pipe(
        Effect.andThen(reactivity.invalidate(["ai"])),
        Effect.match({ onSuccess: () => AiMessage.Finished({ error: null }), onFailure: () => AiMessage.Finished({ error: strings.errors.generic }) })
      )
    }
  }))
}

const Form = Schema.Struct({
  provider: Provider,
  baseUrl: Schema.String,
  chatModel: Schema.String,
  apiKey: Schema.String,
  hasApiKey: Schema.Boolean,
  embedding: Schema.Boolean,
  embeddingProvider: EmbeddingProvider,
  embeddingBaseUrl: Schema.String,
  embeddingModel: Schema.String,
  embeddingApiKey: Schema.String,
  embeddingHasApiKey: Schema.Boolean
})
type Form = typeof Form.Type

const formFrom = (setup: typeof AiSetupSchema.Type | null): Form => ({
  provider: setup?.provider ?? "openai",
  baseUrl: setup?.baseUrl ?? "",
  chatModel: setup?.chatModel ?? "",
  apiKey: "",
  hasApiKey: setup?.hasApiKey ?? false,
  embedding: setup === null || setup.embedding !== null,
  embeddingProvider: setup?.embedding?.provider ?? "openai",
  embeddingBaseUrl: setup?.embedding?.baseUrl ?? "",
  embeddingModel: setup?.embedding?.model ?? "",
  embeddingApiKey: "",
  embeddingHasApiKey: setup?.embedding?.hasApiKey ?? false
})

/** A blank key keeps the stored one, so a form never needs to show or resend it. */
const toInput = (form: Form): AiSetupInput => ({
  provider: form.provider,
  baseUrl: form.provider === "openai-compatible" ? form.baseUrl : null,
  chatModel: form.chatModel,
  ...(form.apiKey.trim() === "" ? {} : { apiKey: form.apiKey }),
  embedding: form.embedding
    ? {
      provider: form.embeddingProvider,
      baseUrl: form.embeddingProvider === "openai-compatible" ? form.embeddingBaseUrl : null,
      model: form.embeddingModel,
      ...(form.embeddingApiKey.trim() === "" ? {} : { apiKey: form.embeddingApiKey })
    }
    : null
})

type FieldName = typeof AiMessage.cases.UpdatedField.Type["field"]

/**
 * The AI provider for this Aruvi (admins) or for one person's library. The
 * server checks a setup with the provider before saving it.
 */
export const AiSection = Html.component({
  name: "AiSection",
  props: Schema.Struct({ scope: Scope }),
  model: Schema.Struct({ form: Schema.NullOr(Form), error: Schema.NullOr(Schema.String) }),
  message: AiMessage,
  queries: {
    instance: { query: GetInstanceAi, args: ({ props }) => props.scope === "instance" ? {} : undefined },
    mine: { query: GetMyAi, args: ({ props }) => props.scope === "me" ? {} : undefined }
  }
}).make({
  init: () => ({ form: null, error: null }),
  update: ($, message) => {
    const form = $.model.form
    const edit = (patch: Partial<Form>) => form === null ? $ : $.evolve({ form: { ...form, ...patch } })
    return AiMessage.match(message, {
      ClickedChange: ({ setup }) => $.evolve({ form: formFrom(setup), error: null }),
      ClickedCancel: () => $.evolve({ form: null, error: null }),
      PickedProvider: ({ value }) =>
        // Anthropic has no embeddings, so search by meaning needs another provider.
        edit({ provider: value, ...(value === "openai-compatible" ? { embeddingProvider: "openai-compatible" as const } : value === "openai" ? { embeddingProvider: "openai" as const } : {}) }),
      UpdatedField: ({ field, value }) => edit({ [field]: value } as Partial<Form>),
      ToggledEmbedding: ({ on }) => edit({ embedding: on }),
      PickedEmbeddingProvider: ({ value }) => edit({ embeddingProvider: value }),
      Submitted: () => form === null ? $ : $.evolve({ error: null }).run(SaveAi.make({ scope: $.props.scope, input: toInput(form) })),
      ClickedRemove: () => $.run(ChangeAi.make({ action: "remove", scope: $.props.scope })),
      ToggledJob: ({ job, on }) => $.run(ChangeAi.make({ action: "jobs", scope: "instance", jobs: { [job]: on } })),
      ClickedBackfill: () => $.run(ChangeAi.make({ action: "backfill", scope: "instance" })),
      Finished: ({ error }) => error === null ? $.evolve({ form: null, error: null }) : $.evolve({ error })
    })
  },
  view: (h, model) => {
    const busy = h.isRunning(SaveAi) || h.isRunning(ChangeAi)
    const body = (setup: typeof AiSetupSchema.Type | null) => [
      model.form === null ? summaryView(h, setup, busy) : formView(h, model.form, h.props.scope, busy),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
    ]
    const loading = () => h.p.class("muted").children(strings.loading)
    const failed = () => h.p.class("notice", "error").children(strings.errors.generic)
    return h.section.class("card-section").attr("aria-labelledby", `ai-${h.props.scope}-title`).children(
      h.h2.id(`ai-${h.props.scope}-title`).children(h.props.scope === "instance" ? t.instanceTitle : t.myTitle),
      h.p.class("muted").children(h.props.scope === "instance" ? t.instanceIntro : t.myIntro),
      h.props.scope === "instance"
        ? AsyncResult.match(h.queries.instance, {
          onInitial: loading,
          onFailure: failed,
          onSuccess: ({ value }) => [...body(value.setup), value.setup !== null && instanceExtras(h, value, busy)]
        })
        : AsyncResult.match(h.queries.mine, {
          onInitial: loading,
          onFailure: failed,
          onSuccess: ({ value }) => [
            value.own === null && model.form === null && h.p.children(value.usesDefault ? t.usingDefault : t.noDefault),
            ...body(value.own)
          ]
        })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetInstanceAi.layer, GetMyAi.layer, SaveAi.layer, ChangeAi.layer).pipe(Layer.provide(ApiClient.layer))
  )
)

type View = Html.H<typeof AiMessage.Type>

const providerName = (provider: string) => t.providers[provider as keyof typeof t.providers] ?? provider

const summaryView = (h: View, setup: typeof AiSetupSchema.Type | null, busy: boolean) =>
  setup === null
    ? h.button.class("button").attr("type", "button").on("click", AiMessage.ClickedChange({ setup: null }))
      .children(icon(h, "sparkles"), t.setUp)
    : h.div.class("stack").children(
      h.dl.class("details").children(
        h.dt(t.provider), h.dd(providerName(setup.provider), setup.baseUrl !== null && h.span.class("muted").children(` · ${setup.baseUrl}`)),
        h.dt(t.chatModel), h.dd(setup.chatModel),
        h.dt(t.searchByMeaning),
        h.dd(setup.embedding === null ? t.off : `${setup.embedding.model} · ${providerName(setup.embedding.provider)}`)
      ),
      h.div.class("row-actions").children(
        h.button.class("button", "small").attr("type", "button").disabled(busy)
          .on("click", AiMessage.ClickedChange({ setup })).children(t.change),
        h.button.class("button", "small", "danger").attr("type", "button").disabled(busy)
          .on("click", AiMessage.ClickedRemove()).children(t.remove)
      )
    )

const textField = (
  h: View,
  options: { id: string; label: string; field: FieldName; value: string; placeholder?: string; type?: string; hint?: string }
) =>
  h.div.class("field").children(
    h.label.attr("for", options.id).children(options.label),
    h.input.class("input").id(options.id)
      .attrs({
        type: options.type ?? "text",
        autocomplete: "off",
        spellcheck: "false",
        ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
        ...(options.hint === undefined ? {} : { "aria-describedby": `${options.id}-hint` })
      })
      .value(options.value)
      .on("input", ({ value }) => AiMessage.UpdatedField({ field: options.field, value })),
    options.hint !== undefined && h.p.class("hint").id(`${options.id}-hint`).children(options.hint)
  )

const formView = (h: View, form: Form, scope: Scope, busy: boolean) => {
  const id = (name: string) => `ai-${scope}-${name}`
  return h.form.class("stack").on("submit", AiMessage.Submitted()).children(
    h.div.class("field").children(
      h.label.attr("for", id("provider")).children(t.provider),
      h.select.class("select").id(id("provider")).value(form.provider)
        .on("change", ({ value }) => AiMessage.PickedProvider({ value: value as Form["provider"] }))
        .children((["openai", "anthropic", "openai-compatible"] as const).map((value) =>
          h.option.key(value).attr("value", value).children(providerName(value))
        ))
    ),
    form.provider === "openai-compatible" &&
      textField(h, { id: id("base-url"), label: t.baseUrl, field: "baseUrl", value: form.baseUrl, placeholder: "http://localhost:11434/v1", hint: t.baseUrlHint }),
    textField(h, { id: id("chat-model"), label: t.chatModel, field: "chatModel", value: form.chatModel, hint: t.chatModelHint }),
    textField(h, {
      id: id("api-key"),
      label: t.apiKey,
      field: "apiKey",
      type: "password",
      value: form.apiKey,
      hint: form.hasApiKey ? t.keyKept : form.provider === "openai-compatible" ? t.keyOptional : t.keyHint
    }),
    h.label.class("switch-row").children(
      h.input.attrs({ type: "checkbox", role: "switch" }).checked(form.embedding)
        .on("change", ({ checked }) => AiMessage.ToggledEmbedding({ on: checked })),
      h.span(h.strong(t.searchByMeaning), h.span.class("hint").children(form.provider === "anthropic" ? t.anthropicEmbeddings : t.embeddingsHint))
    ),
    form.embedding && h.fieldset.class("stack", "nested").children(
      h.legend.class("visually-hidden").children(t.searchByMeaning),
      h.div.class("field").children(
        h.label.attr("for", id("embedding-provider")).children(t.embeddingProvider),
        h.select.class("select").id(id("embedding-provider")).value(form.embeddingProvider)
          .on("change", ({ value }) => AiMessage.PickedEmbeddingProvider({ value: value as Form["embeddingProvider"] }))
          .children((["openai", "openai-compatible"] as const).map((value) =>
            h.option.key(value).attr("value", value).children(providerName(value))
          ))
      ),
      form.embeddingProvider === "openai-compatible" &&
        textField(h, { id: id("embedding-url"), label: t.baseUrl, field: "embeddingBaseUrl", value: form.embeddingBaseUrl, placeholder: "http://localhost:11434/v1" }),
      textField(h, { id: id("embedding-model"), label: t.embeddingModel, field: "embeddingModel", value: form.embeddingModel, placeholder: "text-embedding-3-small" }),
      textField(h, {
        id: id("embedding-key"),
        label: t.embeddingKey,
        field: "embeddingApiKey",
        type: "password",
        value: form.embeddingApiKey,
        hint: form.embeddingHasApiKey ? t.keyKept : t.embeddingKeyHint
      })
    ),
    h.div.class("row-actions").children(
      h.button.class("button", "primary").attr("type", "submit").disabled(busy).children(busy ? t.checking : t.save),
      h.button.class("button").attr("type", "button").disabled(busy).on("click", AiMessage.ClickedCancel()).children(t.cancel)
    )
  )
}

const instanceExtras = (h: View, value: InstanceAi, busy: boolean) =>
  h.div.class("stack").children(
    h.h3(t.jobsTitle),
    (["summaries", "tags", "captions", "embeddings"] as const).map((job) =>
      h.label.key(job).class("switch-row").children(
        h.input.attrs({ type: "checkbox", role: "switch" }).checked(value.jobs[job]).disabled(busy)
          .on("change", ({ checked }) => AiMessage.ToggledJob({ job, on: checked })),
        h.span(h.strong(t.jobs[job].label), h.span.class("hint").children(t.jobs[job].hint))
      )
    ),
    h.h3(t.usageTitle),
    value.usage.length === 0
      ? h.p.class("muted").children(t.noUsage)
      : h.table.class("table").children(
        h.thead(h.tr(h.th.attr("scope", "col").children(t.kind), h.th.attr("scope", "col").children(t.requests), h.th.attr("scope", "col").children(t.tokens))),
        h.tbody(value.usage.map((row) =>
          h.tr.key(row.kind).children(h.td(t.kinds[row.kind as keyof typeof t.kinds] ?? row.kind), h.td(row.requests.toLocaleString()), h.td(row.tokens.toLocaleString()))
        ))
      ),
    h.div.class("row-actions").children(
      h.span.class("muted", "grow").attr("aria-live", "polite").children(t.pending(value.pending)),
      h.button.class("button", "small").attr("type", "button").disabled(busy).on("click", AiMessage.ClickedBackfill()).children(t.backfill)
    )
  )
