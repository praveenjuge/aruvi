import { siteKey } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { count, day, esc, facts, opt, plain, type Site, unavailable } from "./Site.ts"

const stackSites: Record<string, string> = {
  "stackoverflow.com": "stackoverflow",
  "superuser.com": "superuser",
  "serverfault.com": "serverfault",
  "askubuntu.com": "askubuntu",
  "mathoverflow.net": "mathoverflow.net",
  "stackapps.com": "stackapps"
}

const StackOwner = Schema.Struct({ display_name: opt(Schema.String) })

const StackQuestions = Schema.Struct({
  items: Schema.Array(Schema.Struct({
    title: Schema.String,
    link: Schema.String,
    body: opt(Schema.String),
    score: opt(Schema.Finite),
    tags: opt(Schema.Array(Schema.String)),
    owner: opt(StackOwner),
    creation_date: opt(Schema.Finite),
    answer_count: opt(Schema.Finite)
  }))
})

const StackAnswers = Schema.Struct({
  items: Schema.Array(Schema.Struct({
    answer_id: Schema.Finite,
    body: opt(Schema.String),
    score: opt(Schema.Finite),
    is_accepted: opt(Schema.Boolean),
    owner: opt(StackOwner),
    creation_date: opt(Schema.Finite)
  }))
})

export const stackExchange: Site = (url, t) => {
  const host = siteKey(url.hostname)
  const site = stackSites[host] ?? /^([\w-]+)\.stackexchange\.com$/.exec(host)?.[1]
  const id = /^\/(?:questions|q)\/(\d+)/.exec(url.pathname)?.[1]
  if (site === undefined || id === undefined || site === "meta" || site === "api") return undefined
  const api = `https://api.stackexchange.com/2.3/questions/${id}`
  const query = `site=${encodeURIComponent(site)}&filter=withbody`
  return Effect.gen(function*() {
    const [{ items: [question] }, { items: answers }] = yield* Effect.all([
      t.json(StackQuestions, `${api}?${query}`),
      t.json(StackAnswers, `${api}/answers?${query}&sort=votes&order=desc&pagesize=5`).pipe(Effect.orElseSucceed(() => ({ items: [] })))
    ], { concurrency: 2 })
    if (question === undefined) return yield* unavailable()
    return {
      title: plain(question.title),
      siteName: host === "stackoverflow.com" ? "Stack Overflow" : host,
      html: [
        facts(
          question.tags && question.tags.map(esc).join(", "),
          count(question.score, "vote"),
          question.owner?.display_name && `asked by <strong>${esc(plain(question.owner.display_name))}</strong>`,
          day(question.creation_date)
        ),
        question.body ?? "",
        answers.length === 0 ? "" : `<h2>${answers.length === 1 ? "Answer" : "Top answers"}</h2>`,
        ...answers.map((answer) =>
          `<h3>${answer.is_accepted ? "Accepted answer" : "Answer"} · ${esc(count(answer.score, "vote") ?? "")}${
            answer.owner?.display_name ? ` · ${esc(plain(answer.owner.display_name))}` : ""
          }</h3>${answer.body ?? ""}`
        )
      ].join(""),
      base: question.link
    }
  })
}
