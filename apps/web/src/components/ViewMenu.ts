import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Menu } from "effect/ui/kit"
import { strings } from "../strings.ts"
import { icon, type IconName, iconNames } from "./Icons.ts"

const Option = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  icon: Schema.optional(Schema.Literals(iconNames)),
  tone: Schema.optional(Schema.String)
})

const Group = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  value: Schema.String,
  options: Schema.Array(Option),
  /** Side by side, for two choices with an icon each. */
  tiles: Schema.optional(Schema.Boolean)
})

const Action = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  icon: Schema.Literals(iconNames),
  danger: Schema.optional(Schema.Boolean)
})

const ViewMenuMessage = UiSchema.TaggedEnum({ RequestedOpen: {}, RequestedClose: {}, Picked: { value: Schema.String } })

const ViewMenuEvents = UiSchema.TaggedEnum({
  Picked: { group: Schema.String, value: Schema.String },
  Chose: { action: Schema.String }
})

const ACTION = "do"
const valueOf = (group: string, value: string) => `${group}:${value}`

/** The one menu in a page's header: how the page shows things, then what else it can do. */
export const ViewMenu = Html.component({
  name: "ViewMenu",
  props: Schema.Struct({
    groups: Schema.Array(Group),
    actions: Schema.optional(Schema.Array(Action)),
    /** Marks the button when the page isn't showing everything the usual way. */
    changed: Schema.optional(Schema.Boolean)
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ViewMenuMessage,
  events: ViewMenuEvents
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value: picked }) => {
      const [, group = "", value = ""] = /^([^:]*):(.*)$/s.exec(picked) ?? []
      return group === ACTION
        ? $.evolve({ open: false }).emit(ViewMenuEvents.Chose({ action: value }))
        : $.emit(ViewMenuEvents.Picked({ group, value }))
    }
  },
  view: (h, model) => {
    const { groups, actions = [], changed } = h.props
    return Menu(h, {
      props: {
        open: model.open,
        items: [
          ...groups.flatMap((group) =>
            group.options.map(({ value, label }) => ({ value: valueOf(group.name, value), label, checked: value === group.value }))),
          ...actions.map(({ value, label }) => ({ value: valueOf(ACTION, value), label }))
        ],
        side: "bottom",
        align: "end",
        sideOffset: 4
      },
      onEmit: {
        RequestedOpen: () => ViewMenuMessage.RequestedOpen(),
        RequestedClose: () => ViewMenuMessage.RequestedClose(),
        Picked: ({ value }) => ViewMenuMessage.Picked({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined
      },
      view: (menu) =>
        h.div.class("dialog-root").children(
          menu.trigger({ element: h.button.class("button", "view-button", changed === true && "is-changed") }).children(
            icon(h, "sliders"),
            h.span.class("view-button-text").children(strings.library.view)
          ),
          menu.positioner(h.div.class("menu-positioner")).children(
            menu.popup(h.div.class("menu", "view-menu")).children(
              groups.map((group) =>
                menu.group({ element: h.div.class("menu-group", group.tiles === true && "menu-tiles"), group: group.name }).children(
                  menu.groupLabel({ element: h.div.class("menu-label"), group: group.name }).children(group.label),
                  group.options.map((option) => {
                    const value = valueOf(group.name, option.value)
                    return menu.radioItem({ element: h.div.class("menu-item", option.tone), value }).children(
                      option.icon !== undefined && icon(h, option.icon as IconName),
                      option.label,
                      group.tiles !== true && menu.radioItemIndicator({ element: h.span.class("menu-check"), value })?.children(icon(h, "check"))
                    )
                  })
                )
              ),
              actions.length > 0 && h.div.class("menu-group").children(
                actions.map(({ value, label, icon: name, danger }) =>
                  menu.item({ element: h.div.class("menu-item", danger === true && "danger"), value: valueOf(ACTION, value) })
                    .children(icon(h, name as IconName), label)
                )
              )
            )
          )
        )
    })
  }
})
