import { Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Atom } from "effect/reactivity"
import { UiAtom } from "effect/ui"

const local = Atom.runtime(KeyValueStore.layerStorage(() => localStorage))

const detailsOpenAtom = Atom.kvs({ runtime: local, key: "aruvi.details-open", schema: Schema.Boolean, defaultValue: () => true }).pipe(
  Atom.keepAlive
)

export const DetailsOpen = UiAtom.share(detailsOpenAtom, { name: "DetailsOpen", schema: Schema.Boolean })

const sidebarOpenAtom = Atom.kvs({ runtime: local, key: "aruvi.sidebar-open", schema: Schema.Boolean, defaultValue: () => true }).pipe(
  Atom.keepAlive
)

export const SidebarOpen = UiAtom.share(sidebarOpenAtom, { name: "SidebarOpen", schema: Schema.Boolean })
