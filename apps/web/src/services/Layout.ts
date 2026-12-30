import { Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Atom } from "effect/reactivity"
import { UiAtom } from "effect/ui"

/** Layout choices kept in this browser only, like a desktop app's window state. */
const local = Atom.runtime(KeyValueStore.layerStorage(() => localStorage))

const detailsOpenAtom = Atom.kvs({ runtime: local, key: "aruvi.details-open", schema: Schema.Boolean, defaultValue: () => true }).pipe(
  Atom.keepAlive
)

/** Whether an item's details show beside it on wide screens: open until closed, then closed for every item. */
export const DetailsOpen = UiAtom.share(detailsOpenAtom, { name: "DetailsOpen", schema: Schema.Boolean })

const sidebarOpenAtom = Atom.kvs({ runtime: local, key: "aruvi.sidebar-open", schema: Schema.Boolean, defaultValue: () => true }).pipe(
  Atom.keepAlive
)

/** Whether the sidebar shows on wide screens. Phones open it as a drawer instead. */
export const SidebarOpen = UiAtom.share(sidebarOpenAtom, { name: "SidebarOpen", schema: Schema.Boolean })
