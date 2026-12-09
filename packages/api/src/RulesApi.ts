import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Authorization } from "./Authorization.ts"
import { Rule, RuleInput, RulePatch, RuleRun } from "./domain/Rule.ts"
import { BadRequest, NotFound } from "./Errors.ts"

const id = { id: Schema.String }

export class RulesApi extends HttpApiGroup.make("rules")
  .add(
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(Rule) })
      .annotate(
        OpenApi.Description,
        "Every rule. A rule acts on each new item its `query` matches, once: it adds tags, files it in a folder, pins it, puts it in Read later or archives it. `query` is written like a search, such as `site:github.com` or `type:pdf invoice`. Changes rules make are in the activity log under the rule's name and can be undone."
      ),
    HttpApiEndpoint.post("create", "/", { payload: RuleInput, success: Rule, error: [BadRequest, NotFound] })
      .annotate(
        OpenApi.Description,
        "Make a rule. `actions.folder` takes a folder id or a path such as `work/design`. It acts on items saved from now on; run it to act on items already saved."
      ),
    HttpApiEndpoint.patch("update", "/:id", { params: id, payload: RulePatch, success: Rule, error: [BadRequest, NotFound] })
      .annotate(OpenApi.Description, "Change a rule, or switch it off with `enabled: false`. Parts left out stay as they are."),
    HttpApiEndpoint.delete("delete", "/:id", { params: id, error: NotFound })
      .annotate(OpenApi.Description, "Delete a rule. What it already did stays."),
    HttpApiEndpoint.post("run", "/:id/run", { params: id, success: RuleRun, error: [BadRequest, NotFound] })
      .annotate(OpenApi.Description, "Run a rule on the items already in the library that it matches. Items it acted on before are skipped.")
  )
  .middleware(Authorization)
  .prefix("/api/v1/rules")
{}
