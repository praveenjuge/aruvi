/** Lint rules for the ways Aruvi has broken before. `test/lint.test.ts` has the code each one would have stopped. */

interface Node {
  readonly type: string
  readonly parent?: Node
  readonly [key: string]: unknown
}
interface Context {
  readonly sourceCode: { readonly getText: (node: Node) => string }
  readonly report: (problem: { readonly node: Node; readonly message: string }) => void
}
type Check = (context: Context) => Record<string, (node: any) => void>
const rule = (create: Check) => ({ create })

const isFunction = ({ type }: Node) => type === "ArrowFunctionExpression" || type === "FunctionExpression" || type === "FunctionDeclaration"

/** Whether a throw here is caught: in the same function's `try`, or the `try` of an `Effect.try`. */
const isCaught = (node: Node): boolean => {
  for (let child = node, parent = node.parent; parent !== undefined && parent !== null; child = parent, parent = parent.parent) {
    if (parent.type === "TryStatement" && parent["block"] === child) return true
    if (isFunction(child)) return parent.type === "Property" && (parent["key"] as Node)["name"] === "try"
  }
  return false
}

const isAwaited = (timer: Node) => {
  const made = timer.parent?.type === "ArrowFunctionExpression" ? timer.parent.parent : undefined
  return made?.type === "NewExpression" && (made["callee"] as Node)["name"] === "Promise"
}

/** A short wait between looks, as in `while (!ready())`. */
const isInLoop = (timer: Node) => {
  for (let node = timer.parent?.parent; node !== undefined && node !== null && !isFunction(node); node = node.parent) {
    if (/^(?:While|DoWhile|For|ForOf)Statement$/.test(node.type)) return true
  }
  return false
}

const isInCallOf = (node: Node, name: RegExp, { sourceCode }: Context) => {
  for (let parent = node.parent; parent !== undefined && parent !== null; parent = parent.parent) {
    if (parent.type === "CallExpression" && name.test(sourceCode.getText(parent["callee"] as Node))) return true
  }
  return false
}

const startOf = (node: Node | undefined) =>
  node?.type === "Literal" ? String(node["value"])
    : node?.type === "TemplateLiteral" ? (node["quasis"] as ReadonlyArray<{ readonly value: { readonly raw: string } }>)[0]!.value.raw
    : ""

/** Addresses that the browser, Cloudflare or Aruvi itself wrote, so they are whole. */
const ownAddress = /^(?:(?:\w+\.)*(?:location\.href|publicUrl)|import\.meta\.url|(?:this\.)?request\.url(?:\(\))?!?|\(yield\* Address\)\.publicUrl)$/

export default {
  meta: { name: "aruvi" },
  rules: {
    "outside-text-can-be-broken": rule((context) => ({
      NewExpression(node) {
        if (node.callee.name !== "URL" || node.arguments.length === 0) return
        const [address] = node.arguments
        if (startOf(address) !== "" || ownAddress.test(context.sourceCode.getText(address)) || isCaught(node)) return
        context.report({ node, message: "`new URL` throws on a broken address. Use `URL.parse`, which gives null, or `hostOf` from @aruvi/api/urls." })
      },
      CallExpression(node) {
        if (!/^decodeURI(?:Component)?$/.test(node.callee.name ?? "") || isCaught(node)) return
        context.report({ node, message: `\`${node.callee.name}\` throws on a stray percent sign. Use \`decodeEscapes\` from @aruvi/api/urls.` })
      }
    })),

    "fits-sqlite-on-cloudflare": rule((context) => ({
      TaggedTemplateExpression(node) {
        if (!/^sql(?:<|$)|\.sql$/.test(context.sourceCode.getText(node.tag))) return
        const text = node.quasi.quasis.map(({ value }: { value: { raw: string } }) => value.raw).join("\0")
        if (/\b(?:LIKE|GLOB)\s+\0/i.test(text)) context.report({ node, message: "Cloudflare refuses a LIKE or GLOB pattern over 50 bytes. Compare with `=`, `substr` or `instr`." })
        if (/^\s*(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(text)) context.report({ node, message: "Cloudflare refuses these. Use `sql.withTransaction`, or `transactionSync`." })
      },
      CallExpression(node) {
        if (/^sql\.in$/.test(context.sourceCode.getText(node.callee))) context.report({ node, message: "Cloudflare allows 100 parameters in a query. Use `inList` from Database.ts, which sends a list as one." })
        const [query] = node.arguments
        if (/\.(?:exec|prepare|unsafe)$/.test(context.sourceCode.getText(node.callee)) && /^\s*(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(startOf(query))) {
          context.report({ node, message: "Cloudflare refuses these. Use `sql.withTransaction`, or `transactionSync`." })
        }
      }
    })),

    "say-who-asks": rule((context) => ({
      CallExpression(node) {
        if (!/^(?:globalThis\.)?fetch$/.test(context.sourceCode.getText(node.callee)) || !/^https?:\/\/[\w-]+\.\w/.test(startOf(node.arguments[0]))) return
        const sent = node.arguments[1] === undefined ? "" : context.sourceCode.getText(node.arguments[1])
        const needed = startOf(node.arguments[0]).startsWith("https://api.github.com/") ? /\bauthorization:/ : /\bauthorization:|"user-agent":/
        if (!needed.test(sent)) context.report({ node, message: "Other sites turn away requests that don't say who is asking. Send a `user-agent`, and to GitHub's API `authorization`." })
      }
    })),

    "wait-for-what-you-expect": rule((context) => ({
      CallExpression(node) {
        const callee = context.sourceCode.getText(node.callee)
        if (/^(?:globalThis\.)?setTimeout$/.test(callee) && isAwaited(node) && !isInLoop(node)) {
          context.report({ node, message: "A fixed wait is too short on a busy machine. Wait for the thing itself with `vi.waitFor` or `expect.poll`, hold a request back with `Promise.withResolvers`, or see that nothing happens with `staysQuiet`." })
        }
        if (callee.endsWith(".getAlarm") && !isInCallOf(node, /\bwaitFor$/, context)) {
          context.report({ node, message: "A library sets its alarm when it likes, and has none for a moment. Read it inside `vi.waitFor`." })
        }
      }
    }))
  }
}
