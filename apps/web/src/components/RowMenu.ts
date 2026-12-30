import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Menu } from "effect/ui/kit"
import { icon, type IconName, iconNames } from "./Icons.ts"

const Item = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  icon: Schema.Literals(iconNames),
  danger: Schema.optional(Schema.Boolean),
  /** A file to download, instead of a value to emit. */
  download: Schema.optional(Schema.String),
  /** Left out where the row has room for the same control itself. */
  onlyOnPhone: Schema.optional(Schema.Boolean)
})
type Item = typeof Item.Type

const RowMenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String }
})

const RowMenuEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

const onPhone = () => typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches

/** What else a row can do, behind a ⋯ button, or behind a button with words when `text` is given. */
export const RowMenu = Html.component({
  name: "RowMenu",
  props: Schema.Struct({
    label: Schema.String,
    text: Schema.optional(Schema.String),
    icon: Schema.optional(Schema.Literals(iconNames)),
    groups: Schema.Array(Schema.Struct({ label: Schema.optional(Schema.String), items: Schema.Array(Item) }))
  }),
  model: Schema.Struct({ open: Schema.Boolean, phone: Schema.Boolean }),
  message: RowMenuMessage,
  events: RowMenuEvents
}).make({
  init: () => ({ open: false, phone: false }),
  update: {
    RequestedOpen: () => ({ open: true, phone: onPhone() }),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value }) => $.evolve({ open: false }).emit(RowMenuEvents.Picked({ value }))
  },
  view: (h, model) => {
    const { label, text, icon: buttonIcon } = h.props
    const groups = h.props.groups.map((group, index) => ({
      name: `${index}`,
      label: group.label,
      items: group.items.filter((item) => item.onlyOnPhone !== true || model.phone)
    })).filter(({ items }) => items.length > 0)
    return Menu(h, {
      props: {
        open: model.open,
        items: groups.flatMap(({ name, items }) => items.map(({ value, label }) => ({ value, label, group: name }))),
        side: "bottom",
        align: "end"
      },
      onEmit: {
        RequestedOpen: () => RowMenuMessage.RequestedOpen(),
        RequestedClose: () => RowMenuMessage.RequestedClose(),
        Picked: ({ value }) => RowMenuMessage.Picked({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined
      },
      view: (menu) =>
        h.div.class("dialog-root").children(
          text === undefined
            ? menu.trigger({ element: h.button.class("icon-button").attr("aria-label", label) }).children(icon(h, "ellipsis"))
            : menu.trigger({ element: h.button.class("button") }).children(
              buttonIcon !== undefined && icon(h, buttonIcon as IconName),
              text,
              icon(h, "chevronDown")
            ),
          menu.positioner(h.div.class("menu-positioner")).children(
            menu.popup(h.div.class("menu")).children(
              groups.map((group) =>
                menu.group({ element: h.div.class("menu-group"), group: group.name }).children(
                  group.label !== undefined && menu.groupLabel({ element: h.div.class("menu-label"), group: group.name }).children(group.label),
                  group.items.map((item: Item) =>
                    item.download === undefined
                      ? menu.item({ element: h.div.class("menu-item", item.danger === true && "danger"), value: item.value })
                        .children(icon(h, item.icon as IconName), item.label)
                      : menu.linkItem({ element: h.a.class("menu-item").attrs({ href: item.download, download: "" }), value: item.value, closeOnClick: true })
                        .children(icon(h, item.icon as IconName), item.label)
                  )
                )
              )
            )
          )
        )
    })
  }
})
