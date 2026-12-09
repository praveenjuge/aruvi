import type { Rule } from "@aruvi/api/domain/Rule"
import { Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { Refused } from "./Errors.ts"
import { shortId } from "./Format.ts"
import { confirm, folder, print, repeated, yes } from "./Root.ts"
import { Aruvi } from "./Session.ts"

const does = (rule: Rule) =>
  [
    rule.actions.addTags?.length ? `tag ${rule.actions.addTags.join(", ")}` : undefined,
    rule.actions.folder !== undefined ? "move to a folder" : undefined,
    rule.actions.pin === true ? "pin" : undefined,
    rule.actions.readLater === true ? "read later" : undefined,
    rule.actions.archive === true ? "archive" : undefined
  ].filter((part) => part !== undefined).join(", ")

const ruleLines = (rules: ReadonlyArray<Rule>) =>
  rules.map((rule) => `${shortId(rule.id)}  ${rule.enabled ? "on " : "off"}  ${rule.query}  → ${does(rule)}  (${rule.runs} done)`).join("\n")

/** A rule by its id or the last 8 characters of it, as `aruvi rules` shows them. */
const findRule = Effect.fnUntraced(function*(ref: string) {
  const rules = yield* (yield* Aruvi).call((client) => client.rules.list())
  const found = rules.filter((rule) => rule.id === ref || rule.id.endsWith(ref.toLowerCase()))
  if (found.length !== 1) return yield* new Refused({ reason: found.length === 0 ? `No rule matches ${ref}.` : `More than one rule matches ${ref}. Use the full id.` })
  return found[0]!
})

const idArg = Argument.String("rule").pipe(Argument.withDescription("The rule's id, as aruvi rules shows it"))

const ls = Command.make(
  "ls",
  {},
  Effect.fn("aruvi.rules.ls")(function*() {
    const rules = yield* (yield* Aruvi).call((client) => client.rules.list())
    yield* print(rules, (all) => all.length === 0 ? "No rules yet." : ruleLines(all))
  })
).pipe(Command.withAlias("list"), Command.withDescription("List your rules"))

const add = Command.make(
  "add",
  {
    query: Argument.String("search").pipe(Argument.withDescription("Which items, written like a search, such as site:github.com")),
    tag: repeated("tag", "Add a tag. Repeat it for more."),
    folder: folder("Move them to this folder, such as work/design"),
    pin: Flag.Boolean("pin").pipe(Flag.withDescription("Pin them"), Flag.withDefault(false)),
    later: Flag.Boolean("later").pipe(Flag.withDescription("Put them in Read later"), Flag.withDefault(false)),
    archive: Flag.Boolean("archive").pipe(Flag.withDescription("Archive them"), Flag.withDefault(false)),
    run: Flag.Boolean("run").pipe(Flag.withDescription("Also act on items already saved"), Flag.withDefault(false))
  },
  Effect.fn("aruvi.rules.add")(function*(input) {
    const aruvi = yield* Aruvi
    const rule = yield* aruvi.call((client) =>
      client.rules.create({
        payload: {
          name: input.query,
          query: input.query,
          actions: {
            ...(input.tag.length > 0 ? { addTags: input.tag } : {}),
            ...(Option.isSome(input.folder) ? { folder: input.folder.value } : {}),
            ...(input.pin ? { pin: true } : {}),
            ...(input.later ? { readLater: true } : {}),
            ...(input.archive ? { archive: true } : {})
          }
        }
      })
    )
    const ran = input.run ? yield* aruvi.call((client) => client.rules.run({ params: { id: rule.id } })) : undefined
    yield* print({ rule, ran }, () => `Made rule ${shortId(rule.id)}${ran === undefined ? "" : `, and it acted on ${ran.items} saved items`}.`)
  })
).pipe(Command.withDescription("Make a rule that tidies new saves matching a search"))

const run = Command.make(
  "run",
  { id: idArg },
  Effect.fn("aruvi.rules.run")(function*({ id }) {
    const rule = yield* findRule(id)
    const ran = yield* (yield* Aruvi).call((client) => client.rules.run({ params: { id: rule.id } }))
    yield* print(ran, ({ items }) => items === 0 ? "Nothing new matched." : `Acted on ${items} items.`)
  })
).pipe(Command.withDescription("Run a rule on items already saved"))

const toggle = (name: "on" | "off") =>
  Command.make(
    name,
    { id: idArg },
    Effect.fn(`aruvi.rules.${name}`)(function*({ id }) {
      const rule = yield* findRule(id)
      const updated = yield* (yield* Aruvi).call((client) => client.rules.update({ params: { id: rule.id }, payload: { enabled: name === "on" } }))
      yield* print(updated, (r) => `${r.query} is ${name}.`)
    })
  ).pipe(Command.withDescription(name === "on" ? "Switch a rule on" : "Switch a rule off"))

const remove = Command.make(
  "delete",
  { id: idArg, yes },
  Effect.fn("aruvi.rules.delete")(function*({ id, yes }) {
    const rule = yield* findRule(id)
    if (!(yield* confirm(yes, `Delete the rule ${rule.query}? What it did stays.`))) return
    yield* (yield* Aruvi).call((client) => client.rules.delete({ params: { id: rule.id } }))
    yield* print({ deleted: rule.id }, () => `Deleted the rule ${rule.query}. What it did stays.`)
  })
).pipe(Command.withAlias("rm"), Command.withDescription("Delete a rule"))

export const rules = Command.make("rules").pipe(
  Command.withDescription("Rules that tag, file, pin or archive new saves"),
  Command.withSubcommands([ls, add, run, toggle("on"), toggle("off"), remove])
)
