import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"
import { dialogWindow } from "./Controls.ts"

const t = strings.keys

export const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

export type ShortcutRow = { readonly keys: ReadonlyArray<string>; readonly sequence?: boolean; readonly label: string }

export const shortcutGroups: ReadonlyArray<{ readonly title: string; readonly rows: ReadonlyArray<ShortcutRow> }> = [
  {
    title: t.groups.general,
    rows: [
      { keys: [modKey, "K"], label: t.palette },
      { keys: [modKey, "Z"], label: t.undo },
      { keys: ["["], label: t.sidebar },
      { keys: ["⇧", "T"], label: t.theme },
      { keys: [modKey, ","], label: t.settings },
      { keys: ["?"], label: t.help }
    ]
  },
  {
    title: t.groups.go,
    rows: [
      { keys: ["N"], label: t.add },
      { keys: ["G", "E"], sequence: true, label: t.everything },
      { keys: ["G", "P"], sequence: true, label: t.pinned },
      { keys: ["G", "L"], sequence: true, label: t.later },
      { keys: ["G", "A"], sequence: true, label: t.archive },
      { keys: ["G", "T"], sequence: true, label: t.trash },
      { keys: ["G", "S"], sequence: true, label: t.goSettings }
    ]
  },
  {
    title: t.groups.library,
    rows: [
      { keys: ["/"], label: t.search },
      { keys: ["J", "K"], label: t.move },
      { keys: ["O"], label: t.open },
      { keys: ["E"], label: t.edit },
      { keys: ["X"], label: t.select },
      { keys: ["T"], label: t.tag },
      { keys: ["M"], label: t.moveTo },
      { keys: ["#"], label: t.trashIt },
      { keys: ["Esc"], label: t.clear }
    ]
  },
  {
    title: t.groups.item,
    rows: [
      { keys: ["I"], label: t.details },
      { keys: ["E"], label: t.edit },
      { keys: ["R"], label: t.rename },
      { keys: ["P"], label: t.pin },
      { keys: ["L"], label: t.readLater },
      { keys: ["A"], label: t.archiveIt },
      { keys: ["#"], label: t.trashIt },
      { keys: [modKey, "↵"], label: t.saveNote }
    ]
  }
]

export const keycaps = <M>(h: Html.H<M>, row: Pick<ShortcutRow, "keys" | "sequence">) =>
  h.span.class("keycaps").children(
    row.keys.flatMap((key, index) => [
      ...(index > 0 && row.sequence === true ? [h.span.class("keycaps-then").children(t.after)] : []),
      h.kbd.class("keycap").children(key)
    ])
  )

export const shortcutsWindow = <M>(h: Html.H<M>, options: { readonly open: boolean; readonly onClose: M }) =>
  dialogWindow(
    h,
    { key: "shortcuts", open: options.open, title: strings.settings.shortcuts, className: "widest", onClose: options.onClose },
    h.div.class("shortcut-groups").children(
      shortcutGroups.map((group, index) =>
        h.section.key(group.title).class("shortcut-group").attr("aria-labelledby", `keys-${index}`).children(
          h.h3.id(`keys-${index}`).children(group.title),
          h.dl(group.rows.map((row, at) => h.div.key(`${at}`).class("shortcut").children(h.dt(row.label), h.dd(keycaps(h, row)))))
        )
      )
    )
  )
