import type { Html } from "effect/ui/html"
import Check from "vadivam/icons/check"
import ExternalLink from "vadivam/icons/external-link"
import FileX from "vadivam/icons/file-x"
import Undo from "vadivam/icons/undo-2"
import X from "vadivam/icons/x"

type IconNode = typeof Check

/** The few icons the popup uses, all from Vadivam, like the app. */
const icons = {
  check: Check,
  externalLink: ExternalLink,
  fileX: FileX,
  undo: Undo,
  x: X
} satisfies Record<string, IconNode>

export type IconName = keyof typeof icons

const nodes = <M>(h: Html.H<M>, list: IconNode): Array<unknown> =>
  list.map(([tag, attrs, children]) => {
    const values = Object.fromEntries(
      Object.entries(attrs).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => [k, String(v)])
    )
    const element = (h as unknown as Record<string, { attrs: (a: Record<string, string>) => { children: (...c: Array<unknown>) => unknown } }>)[tag]!.attrs(values)
    return children === undefined ? element : element.children(...nodes(h, children))
  })

/** A Vadivam icon in the current text color. Decorative: the control around it carries the name. */
export const icon = <M>(h: Html.H<M>, name: IconName, className = "icon") =>
  h.svg.class(className).attrs({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  }).children(...(nodes(h, icons[name]) as Array<never>))
