import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Tooltip } from "effect/ui/kit"
import { icon, type IconName, iconNames } from "./Icons.ts"

export const tooltipContent = <M>(h: Html.H<M>, label: string, keys: ReadonlyArray<string> = []) => [
  h.span(label),
  keys.length > 0 && h.span.class("tooltip-keys").attr("aria-hidden", "true").children(
    keys.map((key) => h.kbd.key(key).class("tooltip-key").children(key))
  )
]

export const tooltipProps = { delay: 500, sideOffset: 6 } as const

const IconButtonMessage = UiSchema.TaggedEnum({
  RequestedTip: { open: Schema.Boolean },
  Pressed: {}
})

const IconButtonEvents = UiSchema.TaggedEnum({ Pressed: {} })

export const IconButton = Html.component({
  name: "IconButton",
  props: Schema.Struct({
    label: Schema.String,
    icon: Schema.Literals(iconNames),
    keys: Schema.optional(Schema.Array(Schema.String)),
    ariaKeys: Schema.optional(Schema.String),
    small: Schema.optional(Schema.Boolean),
    className: Schema.optional(Schema.String),
    expanded: Schema.optional(Schema.Boolean),
    controls: Schema.optional(Schema.String),
    side: Schema.optional(Schema.Literals(["top", "bottom", "left", "right"]))
  }),
  model: Schema.Struct({ tip: Schema.Boolean }),
  message: IconButtonMessage,
  events: IconButtonEvents
}).make({
  init: () => ({ tip: false }),
  update: {
    RequestedTip: ($, { open }) => $.evolve({ tip: open }),
    Pressed: ($) => $.emit(IconButtonEvents.Pressed())
  },
  view: (h, model) => {
    const p = h.props
    const keys = p.keys ?? []
    return Tooltip(h, {
      props: { ...tooltipProps, open: model.tip, side: p.side ?? "bottom" },
      onEmit: {
        RequestedOpen: () => IconButtonMessage.RequestedTip({ open: true }),
        RequestedClose: () => IconButtonMessage.RequestedTip({ open: false })
      },
      view: (tooltip) =>
        h.span.class("tooltip-root").children(
          Button(h, {
            element: tooltip.trigger(
              h.button.class("icon-button", p.small === true && "small", p.className).attrs({
                "aria-label": p.label,
                ...(p.ariaKeys !== undefined ? { "aria-keyshortcuts": p.ariaKeys } : keys.length > 0 ? { "aria-keyshortcuts": keys.join("+") } : {}),
                ...(p.expanded !== undefined ? { "aria-expanded": `${p.expanded}` } : {}),
                ...(p.controls !== undefined ? { "aria-controls": p.controls } : {})
              })
            ),
            onPress: IconButtonMessage.Pressed()
          }).children(icon(h, p.icon as IconName)),
          tooltip.positioner(h.div.class("tooltip-positioner")).children(
            tooltip.popup(h.div.class("tooltip")).children(tooltipContent(h, p.label, keys))
          )
        )
    })
  }
})
