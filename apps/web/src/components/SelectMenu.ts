import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Select } from "effect/ui/kit"
import { icon } from "./Icons.ts"

const SelectMenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String }
})

const SelectMenuEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

/**
 * A pick-one list drawn with the kit's Select: a button that shows the
 * value and opens a menu. The caller keeps the value and stores what
 * `Picked` asks for. `quiet` draws the button without a border, for use
 * inside another control.
 */
export const SelectMenu = Html.component({
  name: "SelectMenu",
  props: Schema.Struct({
    label: Schema.String,
    hideLabel: Schema.optional(Schema.Boolean),
    value: Schema.String,
    items: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
    quiet: Schema.optional(Schema.Boolean)
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SelectMenuMessage,
  events: SelectMenuEvents
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value }) => $.evolve({ open: false }).emit(SelectMenuEvents.Picked({ value }))
  },
  view: (h, model) => {
    const p = h.props
    return Select(h, {
      props: {
        open: model.open,
        value: p.value,
        items: p.items.map(({ value, label }) => ({ value, label })),
        alignItemWithTrigger: false,
        side: "bottom",
        align: "start"
      },
      onEmit: {
        RequestedOpen: () => SelectMenuMessage.RequestedOpen(),
        RequestedClose: () => SelectMenuMessage.RequestedClose(),
        Picked: ({ value }) => typeof value === "string" ? SelectMenuMessage.Picked({ value }) : undefined,
        Settled: () => undefined
      },
      view: (select) =>
        h.div.class("select-menu").children(
          select.label(h.div.class(p.hideLabel === true ? "visually-hidden" : "select-label")).children(p.label),
          select.trigger(h.button.class("select-trigger", p.quiet === true && "quiet")).children(
            select.value(h.span.class("select-value")),
            select.icon(h.span.class("select-chevron")).children(icon(h, "chevronDown"))
          ),
          select.positioner(h.div.class("menu-positioner")).children(
            select.popup(h.div.class("menu")).children(
              p.items.map(({ value, label }) =>
                select.item({ element: h.div.class("menu-item"), value }).children(
                  select.itemText(h.div.class("nav-label")).children(label),
                  select.itemIndicator({ element: h.span.class("menu-check"), value })?.children(icon(h, "check"))
                )
              )
            )
          )
        )
    })
  }
})
