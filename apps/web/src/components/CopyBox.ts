import { Layer, Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ChangeLog } from "../services/ChangeLog.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { CopyText } from "../services/Commands.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

const t = strings.settings

const CopyMessage = UiSchema.TaggedEnum({ ClickedCopy: {} })

export const CopyBox = Html.component({
  name: "CopyBox",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Null,
  message: CopyMessage
}).make({
  init: () => null,
  update: { ClickedCopy: ($) => $.run(CopyText.make({ text: $.props.text, done: t.copied })) },
  view: (h) =>
    h.div.class("copy-box").children(
      h.code(h.props.text),
      h.button.class("button").attr("type", "button").on("click", CopyMessage.ClickedCopy()).children(icon(h, "copy"), t.copy)
    )
}).pipe(Component.provide(CopyText.layer.pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))))
