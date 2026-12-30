import { Effect, Option, Schema } from "effect"
import { count, esc, facts, link, opt, paragraphs, type Site } from "./Site.ts"

const Crate = Schema.Struct({
  crate: Schema.Struct({
    name: Schema.String,
    description: opt(Schema.String),
    homepage: opt(Schema.String),
    repository: opt(Schema.String),
    documentation: opt(Schema.String),
    downloads: opt(Schema.Finite),
    default_version: opt(Schema.String),
    max_version: opt(Schema.String)
  })
})

export const crates: Site = (url, t) => {
  const name = url.hostname === "crates.io" ? /^\/crates\/([\w-]+)/.exec(url.pathname)?.[1] : undefined
  if (name === undefined) return undefined
  return Effect.gen(function*() {
    const { crate } = yield* t.json(Crate, `https://crates.io/api/v1/crates/${name}`)
    const version = crate.default_version ?? crate.max_version
    const readme = version ? yield* t.text(`https://crates.io/api/v1/crates/${name}/${version}/readme`, "text/html").pipe(Effect.option) : Option.none()
    return {
      title: crate.description ? `${crate.name}: ${crate.description.trim()}` : crate.name,
      siteName: "crates.io",
      html: [
        paragraphs(crate.description ?? ""),
        facts(
          `<code>cargo add ${esc(crate.name)}</code>`,
          version && `version ${esc(version)}`,
          count(crate.downloads, "download"),
          crate.documentation && link(crate.documentation, "docs"),
          crate.repository && link(crate.repository, "repository")
        ),
        Option.getOrElse(readme, () => "")
      ].join(""),
      base: crate.repository ?? `https://crates.io/crates/${crate.name}`
    }
  })
}
