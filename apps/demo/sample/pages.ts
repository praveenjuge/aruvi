import { normalizeUrl } from "@aruvi/api/urls"

/**
 * The web pages the demo knows. Their text is in `public/demo-files/pages`,
 * shortened, and every one of them may be shared: keep it that way, and keep
 * who made it and its licence here, since the demo shows both under the text.
 */
interface Credit {
  readonly by: string
  readonly licence: string
  readonly licenceUrl: string
}

export interface SamplePage extends Credit {
  readonly url: string
  readonly title: string
  readonly site: string
  /** What the demo's stand-in for AI says about it. */
  readonly summary: string
  readonly tags: ReadonlyArray<string>
  readonly picture?: Credit & { readonly from: string }
}

const bySa4 = { licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" }
const bySa3 = { licence: "CC BY-SA 3.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/" }
const by4 = { licence: "CC BY 4.0", licenceUrl: "https://creativecommons.org/licenses/by/4.0/" }
const publicDomain = (licenceUrl: string) => ({ licence: "public domain", licenceUrl })
const commons = (file: string) => `https://commons.wikimedia.org/wiki/File:${file}`

const wikipedia = (page: string, title: string) => ({ url: `https://en.wikipedia.org/wiki/${page}`, title, site: "Wikipedia", by: "Wikipedia contributors", ...bySa4 })
const wikivoyage = (page: string, title: string) => ({ url: `https://en.wikivoyage.org/wiki/${page}`, title, site: "Wikivoyage", by: "Wikivoyage contributors", ...bySa4 })

export const pages = {
  waterfall: {
    ...wikipedia("Waterfall", "Waterfall"),
    summary: "What counts as a waterfall, how rivers carve them out of hard and soft rock, and why people have always travelled to see them.",
    tags: ["nature", "water", "geology"],
    picture: { by: "Diego Delso", ...bySa4, from: commons("Cascada_Dynjandi,_Vestfirðir,_Islandia,_2014-08-14,_DD_136-138_HDR.JPG") }
  },
  monsoon: {
    ...wikipedia("Monsoon", "Monsoon"),
    summary: "The seasonal winds that bring the rains to South Asia and beyond, where the word comes from, and how the system grew stronger as the Tibetan Plateau rose.",
    tags: ["weather", "water", "india"],
    picture: { by: "PlaneMad", ...bySa3, from: commons("Monsoon_clouds_near_Nagercoil.jpg") }
  },
  stepwell: {
    ...wikipedia("Stepwell", "Stepwell"),
    summary: "Wells reached by long flights of steps, built across western India to keep water within reach through the dry season, and as cool places to meet.",
    tags: ["architecture", "water", "india"],
    picture: { by: "Bernard Gagnon", ...bySa3, from: commons("Rani_ki_vav_02.jpg") }
  },
  "filter-coffee": {
    ...wikipedia("Indian_filter_coffee", "Indian filter coffee"),
    summary: "South Indian coffee brewed slowly through a metal filter, mixed with chicory, and served frothy with hot milk in a tumbler and davara.",
    tags: ["coffee", "food", "india"],
    picture: { by: "Vallari.a", ...bySa4, from: commons("Filter_kaapi.JPG") }
  },
  "living-root-bridge": {
    ...wikipedia("Living_root_bridge", "Living root bridge"),
    summary: "Bridges the Khasi and Jaiñtia people grow from the roots of rubber fig trees in Meghalaya. They get stronger with age and can last for centuries.",
    tags: ["nature", "architecture", "india"],
    picture: { by: "Arshiya Urveeja Bose", licence: "CC BY 2.0", licenceUrl: "https://creativecommons.org/licenses/by/2.0/", from: commons("Living_root_bridges,_Nongriat_village,_Meghalaya2.jpg") }
  },
  idli: {
    ...wikipedia("Idli", "Idli"),
    summary: "The steamed rice and lentil cakes of South India: a thousand years of history, how the batter is made, and what to eat them with.",
    tags: ["food", "breakfast", "india"],
    picture: { by: "Soumya dey", ...bySa3, from: commons("Idli_Sambar.JPG") }
  },
  typeface: {
    ...wikipedia("Typeface", "Typeface"),
    summary: "What a typeface is, how it differs from a font, and how families grew from single metal weights to today's superfamilies.",
    tags: ["typography", "design", "history"],
    picture: { by: "William Caslon", ...publicDomain(commons("A_Specimen_by_William_Caslon.jpg")), from: commons("A_Specimen_by_William_Caslon.jpg") }
  },
  memex: {
    ...wikipedia("Memex", "Memex"),
    summary: "Vannevar Bush's 1945 idea of a desk that stores everything you read and links it by association. Hypertext and personal knowledge bases grew from it.",
    tags: ["history", "knowledge", "computing"],
    picture: { by: "Bunyk", ...by4, from: commons("Memex_at_Das_Netz_exhibition_of_Deutsches_Technikmuseum.jpg") }
  },
  "wabi-sabi": {
    ...wikipedia("Wabi-sabi", "Wabi-sabi"),
    summary: "The Japanese taste for what is imperfect, passing and incomplete, from rough tea bowls to rock gardens.",
    tags: ["design", "japan", "craft"],
    picture: { by: "663highland", ...bySa4, from: commons("250201_Ryoan-ji_Kyoto_Japan06s3.jpg") }
  },
  bioluminescence: {
    ...wikipedia("Bioluminescence", "Bioluminescence"),
    summary: "How fireflies, jellyfish and deep-sea animals make their own light, and what they use it for: hiding, hunting and finding each other.",
    tags: ["nature", "science", "ocean"],
    picture: { by: "art farmer", licence: "CC BY-SA 2.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/2.0/", from: commons("Photinus_pyralis_Firefly_glowing.jpg") }
  },
  "nilgiri-railway": {
    ...wikipedia("Nilgiri_Mountain_Railway", "Nilgiri Mountain Railway"),
    summary: "The metre-gauge toy train that climbs from Mettupalayam to Ooty on a rack and pinion, with steam engines still at work.",
    tags: ["trains", "travel", "india"],
    picture: { by: "A.M. Hurrell", ...bySa3, from: commons("NMR_train_at_Ketti_05-02-26_75.jpeg") }
  },
  "western-ghats": {
    ...wikipedia("Western_Ghats", "Western Ghats"),
    summary: "The mountain range along India's west coast that catches the monsoon, feeds its rivers, and holds more kinds of life than almost anywhere.",
    tags: ["nature", "geology", "india"],
    picture: { by: "Mdmadhu", ...bySa4, from: commons("AnaimudiPeak_DSC_4834.jpg") }
  },
  kyoto: {
    ...wikivoyage("Kyoto", "Kyoto travel guide"),
    summary: "Japan's old capital: how the city is laid out, what each season is like, and where its quiet temples and gardens hide.",
    tags: ["travel", "japan"],
    picture: { by: "Tmv", ...bySa4, from: commons("Kiyomizu_Temple_in_Kyoto.jpg") }
  },
  kodaikanal: {
    ...wikivoyage("Kodaikanal", "Kodaikanal travel guide"),
    summary: "A cool hill station in Tamil Nadu: how to get there by train, bus or car, and how to get around once you are up.",
    tags: ["travel", "india"],
    picture: { by: "Suresh Krishna", licence: "CC BY-SA 2.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/2.0/", from: commons("Strobilanths_kunthiana.jpg") }
  },
  bread: {
    url: "https://en.wikibooks.org/wiki/Cookbook:Bread",
    title: "Bread",
    site: "Wikibooks Cookbook",
    by: "Wikibooks contributors",
    ...bySa4,
    summary: "The kinds of bread, and what kneading, resting and baking each do to the dough.",
    tags: ["food", "baking"],
    picture: { by: "Edward Z. Yang", ...publicDomain(commons("Bread_in_Boudin.jpg")), from: commons("Bread_in_Boudin.jpg") }
  },
  "when-to-use-sqlite": {
    url: "https://sqlite.org/whentouse.html",
    title: "Appropriate Uses For SQLite",
    site: "SQLite",
    by: "the SQLite authors",
    ...publicDomain("https://sqlite.org/copyright.html"),
    summary: "Where SQLite fits well, such as apps, devices and most websites, and when a client/server database is the better choice.",
    tags: ["databases", "programming"]
  },
  "twelve-factor-config": {
    url: "https://12factor.net/config",
    title: "The Twelve-Factor App: Config",
    site: "12factor.net",
    by: "Adam Wiggins and contributors",
    ...by4,
    summary: "Keep whatever changes between deploys in the environment, never in the code. A good test: could you open source the code right now?",
    tags: ["programming", "devops"]
  },
  "css-grid": {
    url: "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout/Basic_concepts_of_grid_layout",
    title: "Basic concepts of grid layout",
    site: "MDN Web Docs",
    by: "Mozilla contributors",
    licence: "CC BY-SA 2.5",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/2.5/",
    summary: "Rows, columns, lines and tracks: the ideas behind CSS grid, each with a short example.",
    tags: ["css", "web", "design"]
  },
  "rust-ownership": {
    url: "https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html",
    title: "What is Ownership?",
    site: "The Rust Programming Language",
    by: "the Rust project developers",
    licence: "MIT",
    licenceUrl: "https://github.com/rust-lang/book/blob/main/LICENSE-MIT",
    summary: "How Rust manages memory without a garbage collector: every value has one owner, and it's dropped when the owner goes out of scope.",
    tags: ["rust", "programming"]
  },
  "web-fonts": {
    url: "https://web.dev/articles/font-best-practices",
    title: "Best practices for fonts",
    site: "web.dev",
    by: "Katie Hempenius and Barry Pollard",
    ...by4,
    summary: "Load web fonts without slow text or jumping layouts: declare them early, keep the files small, and choose the right font-display.",
    tags: ["typography", "web", "performance"]
  },
  "design-principles": {
    url: "https://www.gov.uk/guidance/government-design-principles",
    title: "Government Design Principles",
    site: "GOV.UK",
    by: "the UK Government",
    licence: "Open Government Licence v3.0",
    licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    summary: "Eleven principles from the team behind GOV.UK, starting with user needs, doing less, and doing the hard work to make things simple.",
    tags: ["design", "writing"]
  },
  webb: {
    url: "https://science.nasa.gov/mission/webb/about-overview/",
    title: "About the Webb telescope",
    site: "NASA",
    by: "NASA",
    ...publicDomain("https://www.nasa.gov/nasa-brand-center/images-and-media/"),
    summary: "The largest telescope ever sent to space: who built it, where it orbits, and the folding mirrors and sunshield that made it possible.",
    tags: ["space", "science"],
    picture: { by: "NASA", ...publicDomain("https://www.nasa.gov/nasa-brand-center/images-and-media/"), from: "https://science.nasa.gov/mission/webb/about-overview/" }
  },
  "yosemite-waterfalls": {
    url: "https://www.nps.gov/yose/planyourvisit/waterfalls.htm",
    title: "Waterfalls of Yosemite",
    site: "U.S. National Park Service",
    by: "the National Park Service",
    ...publicDomain("https://www.nps.gov/aboutus/disclaimer.htm"),
    summary: "Yosemite's best-known waterfalls, when each one flows, and where to stand to see it. May and June are the loudest.",
    tags: ["travel", "water", "nature"],
    picture: { by: "the National Park Service", ...publicDomain("https://www.nps.gov/aboutus/disclaimer.htm"), from: "https://www.nps.gov/yose/planyourvisit/waterfalls.htm" }
  },
  "ten-simple-rules": {
    url: "https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1003285",
    title: "Ten Simple Rules for Reproducible Computational Research",
    site: "PLOS Computational Biology",
    by: "Sandve, Nekrutenko, Taylor and Hovig",
    ...by4,
    summary: "Ten habits that let you, or anyone else, get the same result twice: keep track of how each result was made, and script what you would do by hand.",
    tags: ["research", "science", "programming"]
  },
  "connect-agents": {
    url: "https://aruvi.praveenjuge.com/agents",
    title: "Connect agents",
    site: "Aruvi",
    by: "the Aruvi project",
    licence: "MIT",
    licenceUrl: "https://github.com/praveenjuge/aruvi/blob/main/LICENSE",
    summary: "Let Claude Code, Codex and other agents read and tidy your library over MCP, with ideas for what to ask them.",
    tags: ["agents", "aruvi"]
  }
} as const satisfies Record<string, SamplePage>

export type PageName = keyof typeof pages

/** Links nobody has saved yet, for trying out a new one. */
export const linksToTry: ReadonlyArray<PageName> = ["bioluminescence", "kyoto", "web-fonts"]

const keyOf = (url: string) => normalizeUrl(url)?.key ?? url
const byUrl = new Map<string, readonly [PageName, SamplePage]>((Object.entries(pages) as Array<[PageName, SamplePage]>).map((entry) => [keyOf(entry[1].url), entry]))
export const pageAt = (url: string) => byUrl.get(keyOf(url))

export const pageFile = (name: PageName) => `/demo-files/pages/${name}.md`
export const pictureFile = (name: PageName) => `/demo-files/pictures/${name}.webp`

const credit = ({ by, licence, licenceUrl }: Credit) => `${by}, [${licence}](${licenceUrl})`

export const creditOf = (page: SamplePage) =>
  [
    `*From [${page.title}](${page.url}) by ${credit(page)}. Shortened for this demo.`,
    page.picture === undefined ? "" : ` [Picture](${page.picture.from}) by ${credit(page.picture)}, resized.`,
    "*"
  ].join("")
