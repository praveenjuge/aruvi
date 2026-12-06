import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, ToggleGroup, Tooltip } from "effect/ui/kit"
import { icon, type IconName, iconNames } from "./Icons.ts"

/**
 * A label for an icon-only control, shown on hover and keyboard focus, with
 * its shortcut as keycaps. The trigger keeps its own `aria-label`; the
 * shortcut also goes in `aria-keyshortcuts`.
 */
export const tooltipContent = <M>(h: Html.H<M>, label: string, keys: ReadonlyArray<string> = []) => [
  h.span(label),
  keys.length > 0 && h.span.class("tooltip-keys").attr("aria-hidden", "true").children(
    keys.map((key) => h.kbd.key(key).class("tooltip-key").children(key))
  )
]

/** One timing for every tooltip. The workspace's TooltipProvider shows the next one at once. */
export const tooltipProps = { delay: 500, sideOffset: 6 } as const

const IconButtonMessage = UiSchema.TaggedEnum({
  RequestedTip: { open: Schema.Boolean },
  Pressed: {}
})

const IconButtonEvents = UiSchema.TaggedEnum({ Pressed: {} })

/**
 * A button that is only an icon, named by `label` and showing it, with its
 * shortcut, in a tooltip. The caller maps `Pressed` to its own message.
 */
export const IconButton = Html.component({
  name: "IconButton",
  props: Schema.Struct({
    label: Schema.String,
    icon: Schema.Literals(iconNames),
    keys: Schema.optional(Schema.Array(Schema.String)),
    /** The `aria-keyshortcuts` value, when the shown keys aren't already in its form. */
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

const IconToggleMessage = UiSchema.TaggedEnum({
  RequestedTip: { value: Schema.NullOr(Schema.String) },
  Picked: { value: Schema.String }
})

const IconToggleEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

/**
 * A row of icon buttons where one is on, such as grid or list. Each shows
 * its label in a tooltip. Pressing the one that's on keeps it.
 */
export const IconToggle = Html.component({
  name: "IconToggle",
  props: Schema.Struct({
    label: Schema.String,
    value: Schema.String,
    options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String, icon: Schema.Literals(iconNames) }))
  }),
  model: Schema.Struct({ tip: Schema.NullOr(Schema.String) }),
  message: IconToggleMessage,
  events: IconToggleEvents
}).make({
  init: () => ({ tip: null }),
  update: {
    // A close for a button whose tooltip isn't open leaves the one that is.
    RequestedTip: ($, { value }) => value === null || $.model.tip !== value ? $.evolve({ tip: value }) : $.model,
    Picked: ($, { value }) => $.emit(IconToggleEvents.Picked({ value }))
  },
  view: (h, model) =>
    ToggleGroup(h, {
      props: { value: [h.props.value], items: h.props.options.map(({ value }) => ({ value })) },
      onEmit: ({ value: [picked] }) => picked === undefined ? undefined : IconToggleMessage.Picked({ value: picked }),
      view: (group) =>
        group.root(h.div.class("segmented").attr("aria-label", h.props.label)).children(
          h.props.options.map((option) =>
            Tooltip(h, {
              key: option.value,
              props: { ...tooltipProps, open: model.tip === option.value, side: "bottom" },
              onEmit: {
                RequestedOpen: () => IconToggleMessage.RequestedTip({ value: option.value }),
                RequestedClose: () => model.tip === option.value ? IconToggleMessage.RequestedTip({ value: null }) : undefined
              },
              view: (tooltip) =>
                h.span.class("tooltip-root").children(
                  group.item({
                    element: tooltip.trigger(h.button.class("icon-button").attr("aria-label", option.label)),
                    value: option.value
                  }).children(icon(h, option.icon as IconName)),
                  tooltip.positioner(h.div.class("tooltip-positioner")).children(
                    tooltip.popup(h.div.class("tooltip")).children(tooltipContent(h, option.label))
                  )
                )
            })
          )
        )
    })
})
