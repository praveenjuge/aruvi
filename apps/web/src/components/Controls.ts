import type { Validation, View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { AlertDialog, Field, fieldValidationProps, Input, Switch, ToggleGroup } from "effect/ui/kit"
import { icon, type IconName } from "./Icons.ts"

/**
 * The kit's unstyled parts, drawn once in Aruvi's markup and classes. Pages
 * use these instead of styling a kit part each time.
 */

type Content<M> = View.Content<M> | string | false | null | undefined

/**
 * A labelled input with its error under it. `check` is the field's result
 * from a `Validation`; without one the field is never invalid.
 */
export const textField = <M>(h: Html.H<M>, options: {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly onUpdate: (value: string) => M
  readonly check?: Validation.Field<unknown> | undefined
  readonly type?: string | undefined
  readonly autocomplete?: string | undefined
  readonly placeholder?: string | undefined
  readonly hint?: string | undefined
  readonly disabled?: boolean | undefined
  readonly autofocus?: boolean | undefined
  readonly hideLabel?: boolean | undefined
}) => {
  const { check } = options
  return Field(h, {
    key: options.key,
    props: {
      ...(check === undefined ? { filled: options.value !== "" } : fieldValidationProps(check)),
      disabled: options.disabled ?? false,
      described: options.hint !== undefined
    },
    view: (field) =>
      field.root(h.div.class("field")).children(
        field.label(h.label.class(options.hideLabel === true && "visually-hidden")).children(options.label),
        Input(h, {
          element: field.control(h.input.class("input")),
          props: { value: options.value },
          onUpdate: ({ value }) => options.onUpdate(value)
        }).attrs({
          type: options.type ?? "text",
          autocomplete: options.autocomplete ?? "off",
          ...(options.type === "password" || options.autocomplete === undefined ? { spellcheck: "false" } : {}),
          ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
          ...(options.autofocus === true ? { autofocus: "" } : {})
        }),
        options.hint !== undefined && field.description(h.p.class("field-hint")).children(options.hint),
        field.error(h.p.class("field-error"))?.children(check?._tag === "Invalid" ? check.errors[0] : null)
      )
  })
}

/** A setting that is on or off, with its label beside it. */
export const settingSwitch = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly hint?: string | undefined
  readonly checked: boolean
  readonly disabled?: boolean | undefined
  readonly onToggle: (checked: boolean) => M
}) =>
  Switch(h, {
    props: { checked: options.checked, disabled: options.disabled ?? false },
    onToggle: ({ checked }) => options.onToggle(checked),
    view: (parts) =>
      h.label.class("switch-row").children(
        h.span.class("setting-text").children(
          h.span.class("setting-title").children(options.label),
          options.hint !== undefined && h.span.class("setting-hint").children(options.hint)
        ),
        parts.root(h.button.class("switch").attr("aria-label", options.label)).children(parts.thumb(h.span.class("switch-thumb")))
      )
  })

/**
 * A row of options where at most one is on: view modes, filters, note tabs.
 * Pressing the option that is on asks for `null`.
 */
export const segmented = <M, V extends string>(h: Html.H<M>, options: {
  readonly key: string
  readonly label: string
  readonly value: V | null
  readonly options: ReadonlyArray<{ readonly value: V; readonly label: string; readonly icon?: IconName }>
  readonly onPick: (value: V | null) => M | undefined
  readonly className?: string | undefined
  /** Show only each option's icon, with its label for screen readers and on hover. */
  readonly iconsOnly?: boolean | undefined
}) =>
  ToggleGroup(h, {
    key: options.key,
    props: { value: options.value === null ? [] : [options.value], items: options.options.map(({ value }) => ({ value })) },
    // Every item's value comes from `options`, so the group only ever asks for one of them.
    onEmit: ({ value: [picked] }) => options.onPick((picked ?? null) as V | null),
    view: (group) =>
      group.root(h.div.class("segmented", options.className).attr("aria-label", options.label)).children(
        options.options.map((option) =>
          options.iconsOnly === true && option.icon !== undefined
            ? group.item({
              element: h.button.class("icon-button").attrs({ "aria-label": option.label, title: option.label }),
              value: option.value
            }).children(icon(h, option.icon))
            : group.item({ element: h.button.class("tab"), value: option.value }).children(
              option.icon !== undefined && icon(h, option.icon),
              option.label
            )
        )
      )
  })

/**
 * Asks before something that can't be undone. `trigger` opens it and gets
 * focus back when it closes. `body`, such as a form, goes between the
 * description and the buttons, and then takes the first focus; otherwise
 * Cancel does.
 */
export const confirmDialog = <M>(h: Html.H<M>, options: {
  readonly key: string
  readonly open: boolean
  readonly trigger: Html.Element<M, never, Html.EventsOf<"button">, HTMLButtonElement, "button">
  readonly title: string
  readonly description: string
  readonly cancelLabel: string
  readonly confirm: Content<M>
  readonly body?: Content<M>
  readonly onOpen: M
  readonly onClose: M
}) =>
  AlertDialog(h, {
    key: options.key,
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => options.onOpen,
      RequestedClose: () => options.onClose,
      Settled: () => undefined
    },
    view: (dialog) => {
      const cancel = dialog.close(h.button.class("button"))
      return h.div.class("dialog-root").children(
        dialog.trigger(options.trigger),
        dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog")).children(
              dialog.title(h.h2).children(options.title),
              dialog.description(h.p.class("muted")).children(options.description),
              options.body,
              h.div.class("dialog-actions").children(
                (options.body === undefined ? dialog.initialFocus(cancel) : cancel).children(options.cancelLabel),
                options.confirm
              )
            )
          )
        )
      )
    }
  })
