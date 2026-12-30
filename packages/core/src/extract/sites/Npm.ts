import { decodeEscapes, siteKey } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { esc, facts, link, markdownToHtml, opt, paragraphs, type Site } from "./Site.ts"

const NpmPackage = Schema.Struct({
  name: Schema.String,
  description: opt(Schema.String),
  "dist-tags": opt(Schema.Struct({ latest: opt(Schema.String) })),
  homepage: opt(Schema.String),
  license: opt(Schema.Unknown),
  keywords: opt(Schema.Array(Schema.String)),
  readme: opt(Schema.String),
  repository: opt(Schema.Unknown)
})

export const npm: Site = (url, t) => {
  const name = siteKey(url.hostname) === "npmjs.com" ? /^\/package\/((?:@[\w.-]+\/)?[\w.-]+)/.exec(decodeEscapes(url.pathname))?.[1] : undefined
  if (name === undefined) return undefined
  // The whole document holds the readme; big packages run to megabytes.
  return t.json(NpmPackage, `https://registry.npmjs.org/${name.replace("/", "%2F")}`, { maxBytes: 40 * 1024 * 1024 }).pipe(Effect.map((pkg) => {
    const version = pkg["dist-tags"]?.latest
    return {
      title: pkg.description ? `${pkg.name}: ${pkg.description}` : pkg.name,
      siteName: "npm",
      faviconUrl: null,
      html: [
        paragraphs(pkg.description ?? ""),
        facts(
          `<code>npm install ${esc(pkg.name)}</code>`,
          version && `version ${esc(version)}`,
          typeof pkg.license === "string" && esc(pkg.license),
          pkg.homepage && link(pkg.homepage, pkg.homepage.replace(/^https?:\/\//, ""))
        ),
        pkg.keywords && pkg.keywords.length > 0 ? `<p>Keywords: ${pkg.keywords.map(esc).join(", ")}</p>` : "",
        markdownToHtml(pkg.readme ?? "")
      ].join(""),
      base: `https://www.npmjs.com/package/${pkg.name}`
    }
  }))
}
