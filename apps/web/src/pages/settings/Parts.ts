import { AsyncResult } from "effect/reactivity"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { icon, type IconName } from "../../components/Icons.ts"
import { type BrandName, brandMark } from "../../components/Brands.ts"
import { loading } from "../../components/Loading.ts"
import type { SettingsSection } from "../../routes.ts"
import { strings } from "../../strings.ts"

const t = strings.settings

type Content<M, R = never> = View.Content<M, R> | string | false | null | undefined

export const settingsPage = <M, R = never>(h: Html.H<M>, section: SettingsSection, action: Content<M>, ...content: ReadonlyArray<Content<M, R>>) =>
  h.section.class("settings-page").attr("aria-labelledby", "settings-title").children(
    h.header.class("settings-head").children(
      h.div.class("setting-text").children(
        h.h1.id("settings-title").children(t.sections[section]),
        h.p.class("setting-hint").children(t.about[section])
      ),
      action
    ),
    ...content
  )

/** A titled group of cards. Without a `title` to show, `label` names it for screen readers. */
export const settingsSection = <M, R = never>(h: Html.H<M>, options: {
  readonly id: string
  readonly title?: string
  readonly label?: string
  readonly hint?: string | undefined
  readonly action?: Content<M>
}, ...content: ReadonlyArray<Content<M, R>>) => {
  const section = h.section.key(options.id).class("settings-section")
  if (options.title === undefined) return section.attr("aria-label", options.label ?? "").children(...content)
  return section.attr("aria-labelledby", options.id).children(
    h.div.class("settings-section-head").children(
      h.div.class("setting-text").children(
        h.h2.id(options.id).children(options.title),
        options.hint !== undefined && h.p.class("setting-hint").children(options.hint)
      ),
      options.action
    ),
    ...content
  )
}

type RowText<M> = {
  readonly icon?: IconName
  /** Shown in place of the icon. */
  readonly brand?: BrandName | undefined
  readonly title: Content<M>
  /** Shown beside the title, such as a badge. */
  readonly tag?: Content<M>
  readonly hint?: Content<M> | ReadonlyArray<Content<M>>
  readonly error?: string | null | undefined
}

const rowText = <M>(h: Html.H<M>, row: RowText<M>) => [
  (row.brand !== undefined || row.icon !== undefined) &&
    h.span.class("row-icon").children(row.brand !== undefined ? brandMark(h, row.brand) : icon(h, row.icon!)),
  h.div.class("setting-text").children(
    h.span.class("setting-title").children(row.title, row.tag),
    row.hint !== undefined && h.span.class("setting-hint").children(...(Array.isArray(row.hint) ? row.hint : [row.hint]) as Array<Content<M>>),
    typeof row.error === "string" && h.span.class("setting-hint", "setting-error").children(row.error)
  )
]

/** `wide` gives the control its own line on a phone. */
export const settingRow = <M, R = never>(h: Html.H<M>, row: RowText<M> & { readonly wide?: boolean }, ...controls: ReadonlyArray<Content<M, R>>) =>
  h.div.class("setting-row", row.wide === true && "wide").children(...rowText(h, row), ...controls)

export const settingItem = <M, R = never>(h: Html.H<M>, key: string, row: RowText<M>, ...controls: ReadonlyArray<Content<M, R>>) =>
  h.li.key(key).class("setting-row").children(...rowText(h, row), ...controls)

export const loaded = <M, A, E, R = never>(h: Html.H<M>, result: AsyncResult.AsyncResult<A, E>, view: (value: A) => View.Content<M, R>): View.Content<M, R> =>
  AsyncResult.match(result, {
    onInitial: () => loading(h),
    onFailure: () => h.p.class("notice", "error").attr("role", "alert").children(strings.errors.generic),
    onSuccess: ({ value }): View.Content<M, R> => view(value)
  })
