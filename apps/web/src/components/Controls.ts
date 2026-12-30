import type { Validation, View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { AlertDialog, Button, Dialog, Field, fieldValidationProps, Form, Input, Switch, ToggleGroup } from "effect/ui/kit"
import { strings } from "../strings.ts"
import { icon, type IconName } from "./Icons.ts"
import { TakeFocus } from "./TakeFocus.ts"

type Content<M, R = never> = View.Content<M, R> | string | false | null | undefined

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
  /** For a field in a window that a button or a menu opened. */
  readonly takeFocus?: boolean | undefined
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
          element: field.control(options.takeFocus === true ? h.input.class("input").onMount(TakeFocus()) : h.input.class("input")),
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

export const segmented = <M, V extends string>(h: Html.H<M>, options: {
  readonly key: string
  readonly label: string
  readonly value: V | null
  readonly options: ReadonlyArray<{ readonly value: V; readonly label: string; readonly icon?: IconName }>
  readonly onPick: (value: V | null) => M | undefined
  readonly className?: string | undefined
}) =>
  ToggleGroup(h, {
    key: options.key,
    props: { value: options.value === null ? [] : [options.value], items: options.options.map(({ value }) => ({ value })) },
    onEmit: ({ value: [picked] }) => options.onPick((picked ?? null) as V | null),
    view: (group) =>
      group.root(h.div.class("segmented", options.className).attr("aria-label", options.label)).children(
        options.options.map((option) =>
          group.item({ element: h.button.class("tab"), value: option.value }).children(
            option.icon !== undefined && icon(h, option.icon),
            option.label
          )
        )
      )
  })

/** A window over the page. `open` keeps its content drawn while it fades out, so don't empty it as it closes. */
export const dialogWindow = <M, R = never>(h: Html.H<M>, options: {
  readonly key: string
  readonly open: boolean
  readonly title: string
  readonly hint?: string | undefined
  readonly className?: string | undefined
  readonly onClose: M
}, ...content: ReadonlyArray<Content<M, R>>) =>
  Dialog(h, {
    key: options.key,
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onClose,
      Settled: () => undefined
    },
    view: (dialog) =>
      h.div.class("dialog-root").children(dialog.portal(h.div)?.children(
        dialog.backdrop(h.div.class("dialog-backdrop")),
        dialog.viewport(h.div.class("dialog-viewport")).children(
          dialog.popup(h.div.class("dialog", options.className)).children(
            h.div.class("dialog-head").children(
              dialog.title(h.h2).children(options.title),
              options.hint !== undefined && dialog.description(h.p.class("muted")).children(options.hint)
            ),
            ...content,
            // Last, so the first field gets the focus and not this.
            dialog.close(h.button.class("icon-button", "dialog-close").attr("aria-label", strings.close)).children(icon(h, "x"))
          )
        )
      ))
  })

export const formDialog = <M, R = never>(h: Html.H<M>, options: Parameters<typeof dialogWindow<M, R>>[1] & {
  readonly submit: string
  readonly disabled?: boolean | undefined
  readonly error?: string | null | undefined
  readonly onSubmit: M
}, ...fields: ReadonlyArray<Content<M, R>>) =>
  dialogWindow(h, options, Form(h, {
    onEmit: { Submitted: () => options.onSubmit },
    view: (form) =>
      form.root(h.form.class("dialog-form")).children(
        ...fields,
        typeof options.error === "string" && h.p.class("notice", "error").attr("role", "alert").children(options.error),
        h.div.class("dialog-actions").children(
          h.button.class("button").attr("type", "button").on("click", options.onClose).children(strings.cancel),
          Button(h, {
            element: h.button.class("button", "primary"),
            props: { type: "submit", disabled: options.disabled ?? false, focusableWhenDisabled: true }
          }).children(options.submit)
        )
      )
  }))

/**
 * Asks before something that can't be undone. `trigger` opens it and gets
 * focus back when it closes; without one, whatever had the focus does. `body`, such as a form, goes between the
 * description and the buttons, and then takes the first focus; otherwise
 * Cancel does.
 */
export const confirmDialog = <M>(h: Html.H<M>, options: {
  readonly key: string
  readonly open: boolean
  readonly trigger?: Html.Element<M, never, Html.EventsOf<"button">, HTMLButtonElement, "button">
  readonly title: string
  readonly description: string
  readonly cancelLabel: string
  readonly confirm: Content<M>
  readonly body?: Content<M>
  readonly onOpen?: M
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
        options.trigger !== undefined && dialog.trigger(options.trigger),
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
