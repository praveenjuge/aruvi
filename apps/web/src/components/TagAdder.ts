import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { Combobox } from "effect/ui/kit"
import { ApiClient } from "../services/ApiClient.ts"
import { ListTags } from "../services/Library.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"
import { TakeFocus } from "./TakeFocus.ts"
import { IconButton } from "./Tooltip.ts"

const t = strings.item

const TagAdderMessage = UiSchema.TaggedEnum({
  ClickedAdd: {},
  RequestedOpen: {},
  RequestedClose: {},
  UpdatedText: { text: Schema.String },
  Picked: { name: Schema.String },
  Submitted: {},
  Left: {}
})

const TagAdderEvents = UiSchema.TaggedEnum({ Added: { names: Schema.Array(Schema.String) } })

/** Tags typed with commas between them, as they're kept. */
const namesIn = (text: string) => text.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "")

/**
 * A + that turns into a field for a tag, with the tags already in the library
 * under it. Enter adds what's typed as it is; the arrows reach the list.
 */
export const TagAdder = Html.component({
  name: "TagAdder",
  props: Schema.Struct({ taken: Schema.Array(Schema.String) }),
  model: Schema.Struct({ adding: Schema.Boolean, open: Schema.Boolean, text: Schema.String }),
  message: TagAdderMessage,
  events: TagAdderEvents,
  queries: { tags: { query: ListTags, args: () => ({}) } }
}).make({
  init: () => ({ adding: false, open: false, text: "" }),
  update: {
    ClickedAdd: ($) => $.evolve({ adding: true }),
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    UpdatedText: ($, { text }) => $.evolve({ text, open: true }),
    Picked: ($, { name }) => $.evolve({ text: "", open: false }).emit(TagAdderEvents.Added({ names: [name] })),
    Submitted: ($) => {
      const names = namesIn($.model.text)
      return names.length === 0 ? $.model : $.evolve({ text: "", open: false }).emit(TagAdderEvents.Added({ names }))
    },
    // Text that wasn't added stays, so leaving the field loses nothing.
    Left: ($) => $.model.text.trim() === "" ? $.evolve({ adding: false, open: false, text: "" }) : $.model
  },
  view: (h, model) => {
    if (!model.adding) {
      return IconButton(h, {
        key: "add",
        props: { label: t.addTag, icon: "plus", small: true },
        onEmit: { Pressed: () => TagAdderMessage.ClickedAdd() }
      })
    }
    const typed = model.text.trim().toLowerCase()
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value : []
    const found = tags
      .filter((tag) => !h.props.taken.includes(tag.name) && tag.name.includes(typed))
      .map((tag) => ({ name: tag.name, count: tag.personCount + tag.aiCount }))
      .sort((a, b) => Number(b.name.startsWith(typed)) - Number(a.name.startsWith(typed)) || b.count - a.count)
      .slice(0, 6)
    const isNew = typed !== "" && !typed.includes(",") && !tags.some((tag) => tag.name === typed) && !h.props.taken.includes(typed)
    const counts = new Map(found.map((tag) => [tag.name, tag.count]))
    const options = [
      ...found.map((tag) => ({ value: tag.name, label: tag.name })),
      ...(isNew ? [{ value: typed, label: t.make(typed) }] : [])
    ]
    return Combobox(h, {
      key: "field",
      props: {
        open: model.open && options.length > 0,
        value: null,
        inputValue: model.text,
        items: options,
        filteredItems: options,
        placeholder: t.addTag,
        align: "start"
      },
      onEmit: {
        RequestedOpen: () => TagAdderMessage.RequestedOpen(),
        RequestedClose: () => TagAdderMessage.RequestedClose(),
        Picked: ({ value }) => typeof value === "string" ? TagAdderMessage.Picked({ name: value }) : undefined,
        // Only typing changes the text: the kit would also put a picked label in.
        RequestedInputValue: ({ inputValue, reason }) => reason === "input-change" ? TagAdderMessage.UpdatedText({ text: inputValue }) : undefined,
        Highlighted: () => undefined,
        Settled: () => undefined
      },
      view: (field) =>
        h.form.class("tag-form").on("submit", TagAdderMessage.Submitted()).children(
          field.input(h.input.class("tag-input").attrs({ "aria-label": t.addTag, enterkeyhint: "done" }))
            .onMount(TakeFocus())
            .on("blur", TagAdderMessage.Left())
            .on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: TagAdderMessage.Left(), whileTyping: true }])),
          field.positioner(h.div.class("menu-positioner")).children(
            field.popup(h.div.class("menu")).children(
              field.list(h.div).children(
                field.items.map(({ value, label }) =>
                  field.item({ element: h.div.class("menu-item"), value }).children(
                    icon(h, counts.has(value) ? "hash" : "plus"),
                    h.div.class("nav-label").children(label),
                    counts.has(value) && h.span.class("muted").children(String(counts.get(value)))
                  )
                )
              )
            )
          )
        )
    })
  }
}).pipe(Component.provide(ListTags.layer.pipe(Layer.provide(ApiClient.layer))))
