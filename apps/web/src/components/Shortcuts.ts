import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"

const t = strings.keys

/** "⌘" on Apple devices, "Ctrl" elsewhere, for showing shortcuts that use either. */
export const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

/** One shortcut to show: the keys pressed together, or one after the other. */
export type ShortcutRow = { readonly keys: ReadonlyArray<string>; readonly sequence?: boolean; readonly label: string }

/** Every shortcut in the app, grouped by where it works. The handlers live with their pages. */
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

/** Keys as keycaps. A sequence puts "then" between them for a sequence, such as G then E. */
export const keycaps = <M>(h: Html.H<M>, row: Pick<ShortcutRow, "keys" | "sequence">) =>
  h.span.class("keycaps").children(
    row.keys.flatMap((key, index) => [
      ...(index > 0 && row.sequence === true ? [h.span.class("keycaps-then").children(t.after)] : []),
      h.kbd.class("keycap").children(key)
    ])
  )
