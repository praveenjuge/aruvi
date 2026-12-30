import { Item } from "@aruvi/api/domain/Item"
import { Option, Schema } from "effect"
import { Atom } from "effect/reactivity"
import { UiAtom } from "effect/ui"

/**
 * The library card last pointed at or focused, so its page can show what the
 * card already knew while the full item loads. One slot, kept between the
 * library unmounting and the item page mounting.
 */
export const ItemPreview = UiAtom.share(
  Atom.make<Option.Option<Item>>(Option.none()).pipe(Atom.keepAlive),
  { name: "ItemPreview", schema: Schema.Option(Item) }
)

/** The list an item was opened from: where it is, its name, and its items in order. */
export const ItemList = Schema.Struct({
  href: Schema.String,
  label: Schema.String,
  items: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String }))
})
export type ItemList = typeof ItemList.Type

/** Lets an item's page lead back to that list, and on to the next item in it. */
export const OpenedFrom = UiAtom.share(
  Atom.make<Option.Option<ItemList>>(Option.none()).pipe(Atom.keepAlive),
  { name: "OpenedFrom", schema: Schema.Option(ItemList) }
)
