import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { UNTRUSTED_NOTICE } from "@aruvi/core/agents/ContextPack"
import { Context, Effect, Schema, SchemaAST } from "effect"
import { Tool, Toolkit } from "effect/ai"
import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse
} from "effect/http"
import { HttpApiClient, OpenApi } from "effect/http-api"
import { InProcessCaller } from "../http/Authenticate.ts"

/** What a tool returns when it can't do what was asked. The agent sees the message. */
class ToolError extends Schema.TaggedError<ToolError>()("ToolError", { message: Schema.String }) {}

/**
 * The REST endpoints agents get as MCP tools, by tool name. Each tool takes
 * the endpoint's path, query and body fields side by side, and returns what
 * the endpoint returns. A list comes back under `wrap`, since MCP results are
 * objects.
 */
const exposed = {
  search: { group: "items", endpoint: "search", readonly: true },
  get_item: { group: "items", endpoint: "get", readonly: true, untrusted: true },
  related_items: { group: "items", endpoint: "related", readonly: true, wrap: "items" },
  find_link: { group: "items", endpoint: "findLink", readonly: true },
  shuffle: { group: "items", endpoint: "shuffle", readonly: true },
  context_pack: { group: "items", endpoint: "contextPack", readonly: true },
  save_link: { group: "items", endpoint: "saveLink" },
  save_note: { group: "items", endpoint: "saveNote" },
  update_item: { group: "items", endpoint: "update" },
  update_items: { group: "items", endpoint: "bulk" },
  trash_items: { group: "items", endpoint: "trash", destructive: true },
  restore_items: { group: "items", endpoint: "restore" },
  refetch_items: { group: "items", endpoint: "refetch" },
  list_folders: { group: "folders", endpoint: "list", readonly: true, wrap: "folders" },
  create_folder: { group: "folders", endpoint: "create" },
  update_folder: { group: "folders", endpoint: "update" },
  delete_folder: { group: "folders", endpoint: "delete" },
  suggest_folders: { group: "folders", endpoint: "suggest", untrusted: true },
  list_tags: { group: "tags", endpoint: "list", readonly: true, wrap: "tags" },
  rename_tag: { group: "tags", endpoint: "rename" },
  delete_tag: { group: "tags", endpoint: "delete" },
  tag_cleanup: { group: "tags", endpoint: "cleanup", readonly: true },
  merge_tags: { group: "tags", endpoint: "merge" },
  delete_tags: { group: "tags", endpoint: "deleteMany" },
  list_highlights: { group: "highlights", endpoint: "list", readonly: true, untrusted: true },
  add_highlight: { group: "highlights", endpoint: "create" },
  update_highlight: { group: "highlights", endpoint: "update" },
  delete_highlight: { group: "highlights", endpoint: "delete" },
  list_rules: { group: "rules", endpoint: "list", readonly: true, wrap: "rules" },
  create_rule: { group: "rules", endpoint: "create" },
  update_rule: { group: "rules", endpoint: "update" },
  delete_rule: { group: "rules", endpoint: "delete", destructive: true },
  run_rule: { group: "rules", endpoint: "run" },
  list_feeds: { group: "feeds", endpoint: "list", readonly: true, untrusted: true, wrap: "feeds" },
  follow_feed: { group: "feeds", endpoint: "create" },
  update_feed: { group: "feeds", endpoint: "update" },
  unfollow_feed: { group: "feeds", endpoint: "delete" },
  check_feed: { group: "feeds", endpoint: "check" },
  undo: { group: "activity", endpoint: "undo" },
  redo: { group: "activity", endpoint: "redo" }
} as const satisfies Record<string, {
  readonly group: string
  readonly endpoint: string
  readonly readonly?: boolean
  readonly destructive?: boolean
  readonly untrusted?: boolean
  readonly wrap?: string
}>

type Spec = (typeof exposed)[keyof typeof exposed]

/**
 * The fields of an endpoint's path, query or body, as their decoded types.
 * The API wraps paths and queries in string codecs; agents send JSON, so a
 * number stays a number.
 */
const fieldsOf = (schema: Schema.Top | undefined): Schema.Struct.Fields => {
  if (schema === undefined) return {}
  const ast = SchemaAST.toType(schema.ast)
  if (!SchemaAST.isObjects(ast)) return {}
  return Object.fromEntries(ast.propertySignatures.map((property) => [property.name, Schema.make<Schema.Top>(property.type)]))
}

const endpointOf = (spec: Spec) => {
  const endpoint = Api.groups[spec.group].endpoints[spec.endpoint as never] as unknown as {
    readonly params: Schema.Top | undefined
    readonly query: Schema.Top | undefined
    readonly payload: ReadonlyMap<string, { readonly schemas?: ReadonlyArray<Schema.Top> }>
    readonly success: ReadonlySet<Schema.Top>
    readonly annotations: Context.Context<never>
  }
  const body = endpoint.payload.get("application/json")?.schemas?.[0]
  const parts = { params: fieldsOf(endpoint.params), query: fieldsOf(endpoint.query), payload: fieldsOf(body) }
  const [success] = endpoint.success
  return { parts, success: success!, description: Context.getOrUndefined(endpoint.annotations, OpenApi.Description) ?? "" }
}

/** A generated tool. Its schemas come from the API, which needs no services to decode or encode. */
type ApiTool = Tool.Tool<string, {
  readonly parameters: Schema.Struct<Schema.Struct.Fields> & Schema.Codec<any, any>
  readonly success: Schema.Codec<any, any>
  readonly failure: typeof ToolError
  readonly failureMode: "error"
}, CurrentUser>

const makeTool = (name: string, spec: Spec): ApiTool => {
  const { parts, success, description } = endpointOf(spec)
  const fields = Object.entries({ ...parts.params, ...parts.query, ...parts.payload })
  const result = "untrusted" in spec
    ? Schema.Struct({ ...("wrap" in spec ? { [spec.wrap]: success } : fieldsOf(success)), contentNotice: Schema.String })
    : "wrap" in spec
    ? Schema.Struct({ [spec.wrap]: success })
    : success
  const tool = Tool.make(name, {
    description,
    parameters: fields.length === 0 ? Tool.EmptyParams : Schema.Struct(Object.fromEntries(fields)),
    success: result,
    failure: ToolError,
    failureMode: "error",
    dependencies: [CurrentUser]
  })
  const annotated = "readonly" in spec
    ? tool.annotate(Tool.Readonly, true)
    : "destructive" in spec
    ? tool.annotate(Tool.Destructive, true)
    : tool
  return annotated as unknown as ApiTool
}

const tools = Object.entries(exposed).map(([name, spec]) => makeTool(name, spec))

export const AruviToolkit = Toolkit.make(...tools)

/** Sorts a tool's input into the endpoint's path, query and body. */
const split = (spec: Spec, input: Record<string, unknown>) => {
  const { parts } = endpointOf(spec)
  const pick = (fields: Schema.Struct.Fields) =>
    Object.fromEntries(Object.entries(input).filter(([key]) => Object.hasOwn(fields, key)))
  const request: Record<string, unknown> = {}
  if (Object.keys(parts.params).length > 0) request.params = pick(parts.params)
  if (Object.keys(parts.query).length > 0) request.query = pick(parts.query)
  if (Object.keys(parts.payload).length > 0) request.payload = pick(parts.payload)
  return request
}

/** What an API call fails with: one of the API's own errors, or a client or schema error. */
interface ApiFailure {
  readonly _tag: string
  readonly message: string
}

const apiErrors = new Set(["BadRequest", "NotFound", "Conflict", "Forbidden", "Unauthorized"])

/** The API's own errors are written for people, so the agent sees them as they are. */
const toToolError = (error: ApiFailure) =>
  apiErrors.has(error._tag)
    ? Effect.succeed(new ToolError({ message: error.message }))
    : Effect.as(Effect.logWarning("An MCP tool call failed", error), new ToolError({ message: "Something went wrong. Try again." }))

/**
 * Runs each tool through the same REST handler the web app and the CLI use,
 * in this process: no network, and the agent's already checked identity
 * rides along, so its changes still show as made over MCP.
 */
export const AruviToolkitLive = AruviToolkit.toLayer(Effect.gen(function*() {
  const router = yield* HttpRouter.HttpRouter
  const local = HttpClient.make((request) =>
    Effect.gen(function*() {
      const web = yield* HttpClientRequest.toWeb(request)
      // A failure the routes didn't turn into a response becomes a 500, as it would over HTTP.
      // @effect-diagnostics-next-line anyUnknownInErrorContext:off
      const response = yield* router.asHttpEffect().pipe(
        Effect.catchCause((cause) =>
          Effect.as(Effect.logError("An MCP tool call failed", cause), HttpServerError.causeResponseStripped(cause)[0])
        ),
        Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(web)),
        Effect.scoped
      )
      return HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(response))
    }).pipe(
      Effect.mapError((cause) => new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, cause }) }))
    )
  )
  const client = yield* HttpApiClient.make(Api, { baseUrl: "http://aruvi.internal" }).pipe(
    Effect.provideService(HttpClient.HttpClient, local)
  )

  const handler = (spec: Spec) => (input: Record<string, unknown>) =>
    Effect.gen(function*() {
      const caller = yield* CurrentUser
      const call = (client as unknown as Record<string, Record<string, (request: unknown) => Effect.Effect<unknown, ApiFailure>>>)[
        spec.group
      ]![spec.endpoint]!
      const value = yield* call(split(spec, input)).pipe(
        Effect.provideService(InProcessCaller, caller),
        Effect.catch((error) => Effect.flip(toToolError(error)))
      )
      return "untrusted" in spec
        ? { ...("wrap" in spec ? { [spec.wrap]: value } : value as object), contentNotice: UNTRUSTED_NOTICE }
        : "wrap" in spec
        ? { [spec.wrap]: value }
        : value
    })

  return AruviToolkit.of(
    Object.fromEntries(Object.entries(exposed).map(([name, spec]) => [name, handler(spec)])) as never
  )
}))

