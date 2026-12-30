import { pageAt } from "../sample/pages.ts"

const FEWEST_IN_A_FOLDER = 3

const answer = (content: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 0, completion_tokens: 0 } })

/** Folders for the items' most common tags, from the list `Ai.ts` in core writes: `3. Idli (Wikipedia) #food #india`. */
const groupByTag = (asked: string) => {
  const numbered = new Map<string, Array<number>>()
  for (const [, n, tags] of asked.matchAll(/^(\d+)\. .*?((?: #[\w-]+)+)$/gm)) {
    for (const tag of tags!.trim().split(/ ?#/).filter(Boolean)) numbered.set(tag, [...numbered.get(tag) ?? [], Number(n)])
  }
  const used = new Set<number>()
  return [...numbered].toSorted((a, b) => b[1].length - a[1].length).flatMap(([tag, items]) => {
    const free = items.filter((n) => !used.has(n))
    if (free.length < FEWEST_IN_A_FOLDER) return []
    for (const n of free) used.add(n)
    return [{ name: tag[0]!.toUpperCase() + tag.slice(1), items: free }]
  })
}

/** Stands in for Workers AI: what it would say about the pages the demo knows was written beforehand. */
export const answerAi = (input: Record<string, unknown>) => {
  const asked = (input["messages"] as ReadonlyArray<{ readonly content: unknown }> | undefined)?.at(-1)?.content
  if (typeof asked !== "string") return new Response("The demo has no such model.", { status: 400 })
  if (asked.includes("<items>")) return answer({ folders: groupByTag(asked) })
  const [, page] = pageAt(/^URL: (.*)$/m.exec(asked)?.[1] ?? "") ?? []
  return answer({ summary: page?.summary ?? "", tags: page?.tags ?? [] })
}
