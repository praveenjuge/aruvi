import { AiSetup as AiSetupSchema, AiSetupInput, InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { settingSwitch, textField } from "./Controls.ts"
import { SelectMenu } from "./SelectMenu.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"
import { exactTime } from "./Time.ts"

const t = strings.ai

const Provider = Schema.Literals(["openai", "anthropic", "openai-compatible"])
const EmbeddingProvider = Schema.Literals(["openai", "openai-compatible"])
const JobName = Schema.Literals(["summaries", "tags", "captions", "embeddings"])
const Secret = Schema.Redacted(Schema.String)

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

const AiMessage = UiSchema.TaggedEnum({
  ClickedChange: { setup: Schema.NullOr(AiSetupSchema) },
  ClickedCancel: {},
  PickedProvider: { value: Provider },
  /** Ollama is an OpenAI-compatible server; picking it fills in its usual address and models. */
  PickedOllama: {},
  PickedOllamaEmbeddings: {},
  UpdatedField: { field: Schema.Literals(["baseUrl", "chatModel", "embeddingBaseUrl", "embeddingModel"]), value: Schema.String },
  // Keys travel redacted, so the message log never shows them.
  UpdatedKey: { field: Schema.Literals(["apiKey", "embeddingApiKey"]), value: Secret },
  ToggledEmbedding: { on: Schema.Boolean },
  PickedEmbeddingProvider: { value: EmbeddingProvider },
  Submitted: {},
  ClickedRemove: {},
  ToggledBuiltIn: { on: Schema.Boolean },
  ToggledJob: { job: JobName, on: Schema.Boolean },
  ClickedBackfill: {},
  Finished: { error: Schema.NullOr(Schema.String) }
})

/**
 * Saves a setup after the server checked it with the provider. The keys
 * stay redacted until they're added to the request.
 */
class SaveAi extends Command.Service<SaveAi>()("aruvi/SaveAi", {
  args: { input: AiSetupInput, apiKey: Schema.optional(Secret), embeddingApiKey: Schema.optional(Secret) },
  success: AiMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ input, apiKey, embeddingApiKey }) => {
      const payload: AiSetupInput = {
        ...input,
        ...(apiKey === undefined ? {} : { apiKey: Redacted.value(apiKey) }),
        embedding: input.embedding == null || embeddingApiKey === undefined
          ? input.embedding
          : { ...input.embedding, apiKey: Redacted.value(embeddingApiKey) }
      }
      return api.admin.setAi({ payload }).pipe(
        Effect.andThen(reactivity.invalidate(["ai"])),
        Effect.match({ onSuccess: () => AiMessage.Finished({ error: null }), onFailure: (error) => AiMessage.Finished({ error: failureMessage(error) }) })
      )
    }
  }))
}

class ChangeAi extends Command.Service<ChangeAi>()("aruvi/ChangeAi", {
  args: {
    action: Schema.Literals(["remove", "jobs", "backfill"]),
    jobs: Schema.optional(Schema.Record(Schema.String, Schema.Boolean))
  },
  success: AiMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ action, jobs }) => {
      const call: Effect.Effect<unknown, Error> = action === "remove"
        ? api.admin.clearAi()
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

const Http = Validation.Rule.url({ message: t.addressInvalid })

// Which fields are needed depends on the provider: an OpenAI-compatible
// server needs its address and may not need a key, and a saved key is kept
// when the field is left blank.
const AiForm = Validation.make({
  provider: { value: Provider },
  baseUrl: { required: (values) => values.provider === "openai-compatible" && t.addressRequired, rules: [Http] },
  chatModel: { required: t.modelRequired },
  apiKey: { value: Secret, required: (values) => !values.hasApiKey && values.provider !== "openai-compatible" && t.keyRequired },
  hasApiKey: { value: Schema.Boolean },
  embedding: { value: Schema.Boolean },
  embeddingProvider: { value: EmbeddingProvider },
  embeddingBaseUrl: {
    required: (values) => values.embedding && values.embeddingProvider === "openai-compatible" && t.addressRequired,
    rules: [Http]
  },
  embeddingModel: { required: (values) => values.embedding && t.modelRequired },
  embeddingApiKey: { value: Secret },
  embeddingHasApiKey: { value: Schema.Boolean }
})
type Values = typeof AiForm.State.Type["values"]

const noKey = Redacted.make("")

const formFrom = (setup: AiSetupSchema | null) =>
  AiForm.init({
    // Cloudflare's own AI has no form.
    provider: setup === null || setup.provider === "workers-ai" ? "openai" : setup.provider,
    baseUrl: setup?.baseUrl ?? "",
    chatModel: setup?.chatModel ?? "",
    apiKey: noKey,
    hasApiKey: setup?.hasApiKey ?? false,
    embedding: setup === null || setup.embedding !== null,
    embeddingProvider: setup === null || setup.embedding === null || setup.embedding.provider === "workers-ai" ? "openai" : setup.embedding.provider,
    embeddingBaseUrl: setup?.embedding?.baseUrl ?? "",
    embeddingModel: setup?.embedding?.model ?? "",
    embeddingApiKey: noKey,
    embeddingHasApiKey: setup?.embedding?.hasApiKey ?? false
  })

/** A blank key keeps the stored one, so a form never needs to show or resend it. */
const keyOf = (key: Redacted.Redacted<string>) => Redacted.value(key).trim() === "" ? undefined : key

const saveArgs = (form: Values) => {
  const apiKey = keyOf(form.apiKey)
  const embeddingApiKey = form.embedding ? keyOf(form.embeddingApiKey) : undefined
  return {
    input: {
      provider: form.provider,
      baseUrl: form.provider === "openai-compatible" ? form.baseUrl : null,
      chatModel: form.chatModel,
      embedding: form.embedding
        ? {
          provider: form.embeddingProvider,
          baseUrl: form.embeddingProvider === "openai-compatible" ? form.embeddingBaseUrl : null,
          model: form.embeddingModel
        }
        : null
    },
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(embeddingApiKey === undefined ? {} : { embeddingApiKey })
  }
}


/**
 * The AI provider for this Aruvi, set up by an admin for everyone. The
 * server checks a setup with the provider before saving it.
 */
export const AiSection = Html.component({
  name: "AiSection",
  model: Schema.Struct({ form: Schema.NullOr(AiForm.State), saving: Schema.Boolean, error: Schema.NullOr(Schema.String) }),
  message: AiMessage,
  queries: { instance: { query: GetInstanceAi, args: () => ({}) } }
}).make({
  init: () => ({ form: null, saving: false, error: null }),
  update: ($, message) => {
    const form = $.model.form
    const edit = (change: (state: typeof AiForm.State.Type) => typeof AiForm.State.Type) =>
      form === null ? $ : $.evolve({ form: change(form) })
    return AiMessage.match(message, {
      ClickedChange: ({ setup }) => $.evolve({ form: formFrom(setup), error: null }),
      // Closing the form lets go of any key typed into it.
      ClickedCancel: () => $.model.saving ? $.model : $.evolve({ form: null, error: null }),
      PickedProvider: ({ value }) =>
        // Anthropic has no embeddings, so search by meaning needs another provider.
        edit((state) => {
          const next = AiForm.change(state, "provider", value)
          return value === "anthropic" ? next : AiForm.change(next, "embeddingProvider", value)
        }),
      PickedOllama: () =>
        edit((state) => {
          const filled = (s: typeof AiForm.State.Type, field: "baseUrl" | "chatModel" | "embeddingBaseUrl" | "embeddingModel", value: string) =>
            s.values[field].trim() === "" ? AiForm.change(s, field, value) : s
          let next = AiForm.change(AiForm.change(state, "provider", "openai-compatible"), "embeddingProvider", "openai-compatible")
          next = filled(next, "baseUrl", OLLAMA.url)
          next = filled(next, "chatModel", OLLAMA.chatModel)
          next = filled(next, "embeddingBaseUrl", OLLAMA.url)
          return filled(next, "embeddingModel", OLLAMA.embeddingModel)
        }),
      PickedOllamaEmbeddings: () =>
        edit((state) => {
          const next = AiForm.change(state, "embeddingProvider", "openai-compatible")
          const withUrl = next.values.embeddingBaseUrl.trim() === "" ? AiForm.change(next, "embeddingBaseUrl", OLLAMA.url) : next
          return withUrl.values.embeddingModel.trim() === "" ? AiForm.change(withUrl, "embeddingModel", OLLAMA.embeddingModel) : withUrl
        }),
      UpdatedField: ({ field, value }) => edit(AiForm.change(field, value)),
      UpdatedKey: ({ field, value }) => edit(AiForm.change(field, value)),
      ToggledEmbedding: ({ on }) => edit(AiForm.change("embedding", on)),
      PickedEmbeddingProvider: ({ value }) => edit(AiForm.change("embeddingProvider", value)),
      Submitted: () => {
        if (form === null || $.model.saving) return $.model
        const submitted = AiForm.submit(form)
        return Option.match(AiForm.validate(submitted).value, {
          onNone: () => $.evolve({ form: submitted }),
          onSome: (values) =>
            $.evolve({ form: submitted, saving: true, error: null }).run(SaveAi.make(saveArgs(values)))
        })
      },
      ClickedRemove: () => $.run(ChangeAi.make({ action: "remove" })),
      ToggledBuiltIn: ({ on }) => $.run(ChangeAi.make({ action: "jobs", jobs: { enabled: on } })),
      ToggledJob: ({ job, on }) => $.run(ChangeAi.make({ action: "jobs", jobs: { [job]: on } })),
      ClickedBackfill: () => $.run(ChangeAi.make({ action: "backfill" })),
      Finished: ({ error }) =>
        error === null ? $.evolve({ form: null, saving: false, error: null }) : $.evolve({ saving: false, error })
    })
  },
  view: (h, model) => {
    const busy = model.saving || h.isRunning(ChangeAi)
    const body = (value: InstanceAi) => [
      value.builtIn ? builtInView(h, value, busy) : model.form === null ? summaryView(h, value.setup, busy) : formView(h, model.form, busy),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
    ]
    const loading = () => h.p.class("muted").children(strings.loading)
    const failed = () => h.p.class("notice", "error").children(strings.errors.generic)
    return h.section.class("card-section").attr("aria-labelledby", "ai-title").children(
      h.div.class("section-intro").children(
        h.h2.id("ai-title").children(t.title),
        h.p.class("setting-hint").children(t.hint)
      ),
      AsyncResult.match(h.queries.instance, {
        onInitial: loading,
        onFailure: failed,
        onSuccess: ({ value }) => [...body(value), value.setup !== null && instanceExtras(h, value, busy)]
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetInstanceAi.layer, SaveAi.layer, ChangeAi.layer).pipe(Layer.provide(ApiClient.layer))
  )
)

type View = Html.H<typeof AiMessage.Type>

const chatProviders = ["openai", "anthropic", "openai-compatible"] as const
const embeddingProviders = ["openai", "openai-compatible"] as const

/** Ollama's address on the same machine, and models that do JSON, images and embeddings well. */
const OLLAMA = { url: "http://localhost:11434/v1", chatModel: "gemma3:4b", embeddingModel: "nomic-embed-text" }
const isOllama = (provider: string, baseUrl: string | null) => provider === "openai-compatible" && baseUrl !== null && /:11434(\/|$)/.test(baseUrl)

const providerName = (provider: string, baseUrl: string | null = null) =>
  isOllama(provider, baseUrl) ? t.ollama : t.providers[provider as keyof typeof t.providers] ?? provider

const summaryView = (h: View, setup: AiSetupSchema | null, busy: boolean) =>
  setup === null
    ? h.button.class("button").attr("type", "button").on("click", AiMessage.ClickedChange({ setup: null }))
      .children(icon(h, "sparkles"), t.setUp)
    : h.div.class("stack").children(
      h.dl.class("details").children(
        h.dt(t.provider), h.dd(providerName(setup.provider, setup.baseUrl), setup.baseUrl !== null && h.span.class("muted").children(` · ${setup.baseUrl}`)),
        h.dt(t.chatModel), h.dd(setup.chatModel),
        h.dt(t.searchByMeaning),
        h.dd(setup.embedding === null ? t.off : `${setup.embedding.model} · ${providerName(setup.embedding.provider, setup.embedding.baseUrl)}`)
      ),
      h.div.class("row-actions").children(
        h.button.class("button", "small").attr("type", "button").disabled(busy)
          .on("click", AiMessage.ClickedChange({ setup })).children(t.change),
        h.button.class("button", "small", "danger").attr("type", "button").disabled(busy)
          .on("click", AiMessage.ClickedRemove()).children(t.remove)
      )
    )

/** Cloudflare's own AI: on or off, and nothing to set up. */
const builtInView = (h: View, { setup, pausedUntil }: InstanceAi, busy: boolean) =>
  h.div.class("stack").children(
    settingSwitch(h, { label: t.builtIn, hint: t.builtInHint, checked: setup !== null, disabled: busy, onToggle: (on) => AiMessage.ToggledBuiltIn({ on }) }),
    setup !== null && pausedUntil !== null && h.p.class("notice").attr("role", "status").children(t.paused(exactTime(pausedUntil)))
  )

const formView = (h: View, state: typeof AiForm.State.Type, busy: boolean) => {
  const { fields } = AiForm.validate(state)
  const form = state.values
  const plain = (key: string, label: string, field: "baseUrl" | "chatModel" | "embeddingBaseUrl" | "embeddingModel", placeholder?: string) =>
    textField(h, {
      key,
      label,
      value: fields[field].value,
      check: fields[field],
      placeholder,
      onUpdate: (value) => AiMessage.UpdatedField({ field, value })
    })
  // The key is unwrapped only to fill the input, and wrapped again as it leaves.
  const secret = (key: string, label: string, field: "apiKey" | "embeddingApiKey", placeholder: string | undefined) =>
    textField(h, {
      key,
      label,
      type: "password",
      value: Redacted.value(fields[field].value),
      check: fields[field],
      placeholder,
      onUpdate: (value) => AiMessage.UpdatedKey({ field, value: Redacted.make(value) })
    })
  return Form(h, {
    onEmit: () => AiMessage.Submitted(),
    view: (parts) =>
      parts.root(h.form.class("stack")).children(
        SelectMenu(h, {
          key: "provider",
          props: {
            label: t.provider,
            value: isOllama(form.provider, form.baseUrl) ? "ollama" : form.provider,
            items: [...chatProviders.map((value) => ({ value, label: providerName(value) })), { value: "ollama", label: t.ollama }]
          },
          onEmit: {
            Picked: ({ value }) => {
              if (value === "ollama") return AiMessage.PickedOllama()
              const provider = chatProviders.find((p) => p === value)
              return provider === undefined ? undefined : AiMessage.PickedProvider({ value: provider })
            }
          }
        }),
        form.provider === "openai-compatible" && plain("base-url", t.baseUrl, "baseUrl", "http://localhost:11434/v1"),
        plain("chat-model", t.chatModel, "chatModel"),
        // A blank key keeps the saved one; the placeholder says when there is one.
        secret("api-key", t.apiKey, "apiKey", form.hasApiKey ? t.keySaved : form.provider === "openai-compatible" ? t.optional : undefined),
        settingSwitch(h, { label: t.searchByMeaning, checked: form.embedding, onToggle: (on) => AiMessage.ToggledEmbedding({ on }) }),
        form.embedding && h.fieldset.class("stack", "nested").children(
          h.legend.class("visually-hidden").children(t.searchByMeaning),
          SelectMenu(h, {
            key: "embedding-provider",
            props: {
              label: t.embeddingProvider,
              value: isOllama(form.embeddingProvider, form.embeddingBaseUrl) ? "ollama" : form.embeddingProvider,
              items: [...embeddingProviders.map((value) => ({ value, label: providerName(value) })), { value: "ollama", label: t.ollama }]
            },
            onEmit: {
              Picked: ({ value }) => {
                if (value === "ollama") return AiMessage.PickedOllamaEmbeddings()
                const provider = embeddingProviders.find((p) => p === value)
                return provider === undefined ? undefined : AiMessage.PickedEmbeddingProvider({ value: provider })
              }
            }
          }),
          form.embeddingProvider === "openai-compatible" &&
            plain("embedding-url", t.baseUrl, "embeddingBaseUrl", "http://localhost:11434/v1"),
          plain("embedding-model", t.embeddingModel, "embeddingModel", "text-embedding-3-small"),
          secret("embedding-key", t.embeddingKey, "embeddingApiKey", form.embeddingHasApiKey ? t.keySaved : t.sameKey)
        ),
        h.div.class("row-actions").children(
          Button(h, {
            element: h.button.class("button", "primary"),
            props: { type: "submit", disabled: busy, focusableWhenDisabled: true }
          }).children(busy ? t.checking : t.save),
          h.button.class("button").attr("type", "button").disabled(busy).on("click", AiMessage.ClickedCancel()).children(t.cancel)
        )
      )
  })
}

const instanceExtras = (h: View, value: InstanceAi, busy: boolean) =>
  h.div.class("stack").children(
    h.h3.class("subhead").children(t.jobsTitle),
    (["summaries", "tags", "captions", "embeddings"] as const).map((job) =>
      settingSwitch(h, {
        label: t.jobs[job],
        checked: value.jobs[job],
        disabled: busy,
        onToggle: (on) => AiMessage.ToggledJob({ job, on })
      }).key(job)
    ),
    h.h3.class("subhead").children(t.usageTitle),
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
