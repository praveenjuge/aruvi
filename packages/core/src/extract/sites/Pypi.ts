import { siteKey } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { esc, facts, markdownToHtml, opt, paragraphs, type Site } from "./Site.ts"

const PypiProject = Schema.Struct({
  info: Schema.Struct({
    name: Schema.String,
    version: opt(Schema.String),
    summary: opt(Schema.String),
    description: opt(Schema.String),
    description_content_type: opt(Schema.String),
    license: opt(Schema.String),
    requires_python: opt(Schema.String),
    project_url: opt(Schema.String)
  })
})

export const pypi: Site = (url, t) => {
  const name = siteKey(url.hostname) === "pypi.org" ? /^\/project\/([\w.-]+)/.exec(url.pathname)?.[1] : undefined
  if (name === undefined) return undefined
  return t.json(PypiProject, `https://pypi.org/pypi/${name}/json`).pipe(Effect.map(({ info }) => ({
    title: info.summary ? `${info.name}: ${info.summary}` : info.name,
    siteName: "PyPI",
    html: [
      paragraphs(info.summary ?? ""),
      facts(
        `<code>pip install ${esc(info.name)}</code>`,
        info.version && `version ${esc(info.version)}`,
        info.license && info.license.length < 60 && esc(info.license),
        info.requires_python && `Python ${esc(info.requires_python)}`
      ),
      /markdown/i.test(info.description_content_type ?? "")
        ? markdownToHtml(info.description ?? "")
        : `<pre><code>${esc(info.description ?? "")}</code></pre>`
    ].join(""),
    base: `https://pypi.org/project/${info.name}/`
  })))
}
