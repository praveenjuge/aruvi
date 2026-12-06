import type { Html } from "effect/ui/html"
import { keycaps, shortcutGroups } from "../../components/Shortcuts.ts"

/** Every keyboard shortcut, grouped by where it works. */
export const KeyboardSettings = <M>(h: Html.H<M>) =>
  h.div.class("stack").children(
    shortcutGroups.map((group, index) =>
      h.section.key(group.title).class("card-section", "shortcut-group").attr("aria-labelledby", `keys-${index}`).children(
        h.h2.id(`keys-${index}`).children(group.title),
        h.dl.class("shortcut-list").children(
          group.rows.map((row, at) =>
            h.div.key(`${at}`).class("shortcut").children(h.dt(row.label), h.dd(keycaps(h, row)))
          )
        )
      )
    )
  )
