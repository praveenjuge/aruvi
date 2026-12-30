import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { OpenApi } from "effect/http-api"
import { Api } from "../../../packages/api/src/Api.ts"

/**
 * What the phone apps can count on. An installed app isn't updated along with
 * the Aruvi it talks to, so an answer keeps every field it had, and a request
 * never needs a new one. The file lists both, one a line.
 */
const file = join(import.meta.dirname, "installed-apps.txt")

interface Shape {
  readonly $ref?: string
  readonly type?: string | ReadonlyArray<string>
  readonly properties?: Record<string, Shape>
  readonly required?: ReadonlyArray<string>
  readonly items?: Shape
  readonly anyOf?: ReadonlyArray<Shape>
  readonly allOf?: ReadonlyArray<Shape>
  readonly enum?: ReadonlyArray<unknown>
}

const spec = OpenApi.fromApi(Api)
const schemas = spec.components.schemas as Record<string, Shape>
const resolve = (shape: Shape): Shape => shape.$ref === undefined ? shape : schemas[shape.$ref.split("/").pop()!]!
const nameOf = (shape: Shape): string => {
  if (shape.$ref !== undefined) return shape.$ref.split("/").pop()!
  if (shape.anyOf !== undefined) return shape.anyOf.map(nameOf).join(" or ")
  if (shape.type === "array") return `list of ${nameOf(shape.items ?? {})}`
  return String(shape.type ?? "anything")
}

/** Each field of an answer, with its type and whether it's always there. */
const answers = (at: string, shape: Shape, seen: ReadonlyArray<string> = []): ReadonlyArray<string> => {
  if (shape.$ref !== undefined && seen.includes(shape.$ref)) return []
  const inside = shape.$ref === undefined ? seen : [...seen, shape.$ref]
  const { properties = {}, required = [], items, anyOf = [] } = resolve(shape)
  return [
    ...Object.entries(properties).flatMap(([name, field]) => [
      `${at}.${name}: ${nameOf(field)}${required.includes(name) ? "" : ", sometimes"}`,
      ...answers(`${at}.${name}`, field, inside)
    ]),
    ...(items === undefined ? [] : answers(`${at}[]`, items, inside)),
    ...anyOf.flatMap((one) => answers(at, one, inside))
  ]
}

interface Operation {
  readonly parameters?: ReadonlyArray<{ readonly name: string; readonly required?: boolean }>
  readonly requestBody?: { readonly content: Record<string, { readonly schema: Shape }> }
  readonly responses: Record<string, { readonly content?: Record<string, { readonly schema: Shape }> }>
}

const promises = () => {
  const lines = new Set<string>()
  for (const [path, operations] of Object.entries(spec.paths)) {
    if (path.startsWith("/api/v1/admin")) continue
    for (const [method, operation] of Object.entries(operations as unknown as Record<string, Operation>)) {
      const name = `${method.toUpperCase()} ${path}`
      lines.add(`${name} answers`)
      for (const [status, { content = {} }] of Object.entries(operation.responses)) {
        if (!status.startsWith("2")) continue
        for (const { schema } of Object.values(content)) for (const line of answers(`${name} answers`, schema)) lines.add(line)
      }
      for (const parameter of operation.parameters ?? []) if (parameter.required === true) lines.add(`${name} needs ${parameter.name}`)
      for (const { schema } of Object.values(operation.requestBody?.content ?? {})) {
        for (const field of resolve(schema).required ?? []) lines.add(`${name} needs ${field}`)
      }
    }
  }
  return [...lines].sort()
}

it("keeps every promise to apps people have already installed", () => {
  const now = promises()
  const before = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : now
  const needs = (line: string) => line.includes(" needs ")
  expect(before.filter((line) => !needs(line) && !now.includes(line)), "Gone from an answer, which breaks installed apps").toEqual([])
  const operations = new Set(before.filter((line) => line.endsWith(" answers")))
  const known = (line: string) => operations.has(`${line.split(" needs ")[0]} answers`)
  expect(now.filter((line) => needs(line) && known(line) && !before.includes(line)), "Newly needed in a request, which breaks installed apps").toEqual([])
})

/** New fields join the file with `pnpm vitest run --project scripts installed-apps --update`. */
it("lists what's new for apps", () => expect(`${promises().join("\n")}\n`).toMatchFileSnapshot(file))
