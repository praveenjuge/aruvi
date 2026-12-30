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
const cc0 = { licence: "CC0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/" }
const commons = (file: string) => `https://commons.wikimedia.org/wiki/File:${file}`

const wikipedia = (page: string, title: string) => ({ url: `https://en.wikipedia.org/wiki/${page}`, title, site: "Wikipedia", by: "Wikipedia contributors", ...bySa4 })
const wikivoyage = (page: string, title: string) => ({ url: `https://en.wikivoyage.org/wiki/${page}`, title, site: "Wikivoyage", by: "Wikivoyage contributors", ...bySa4 })

const MUSEUM = "the Art Institute of Chicago"
/** The museum's own text about a work out of copyright, and its photograph of it. */
const artwork = (id: number, title: string) => {
  const url = `https://www.artic.edu/artworks/${id}`
  return { url, title, site: "Art Institute of Chicago", by: MUSEUM, ...by4, picture: { by: MUSEUM, ...cc0, from: url } }
}
const standardEbook = (path: string, title: string) => ({ url: `https://standardebooks.org/ebooks/${path}`, title, site: "Standard Ebooks", by: "Standard Ebooks", ...cc0 })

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
  },
  "great-wave": {
    ...artwork(24645, "The Great Wave, Katsushika Hokusai"),
    summary: "Hokusai's print of boats under a towering wave, with Mount Fuji small in the distance. It was made for a series of views of the mountain.",
    tags: ["art", "print", "japan", "water"]
  },
  "shower-below-the-summit": {
    ...artwork(87008, "Shower Below the Summit, Katsushika Hokusai"),
    summary: "Mount Fuji in clear light while lightning breaks over its dark foot. One of the boldest prints in Hokusai's series.",
    tags: ["art", "print", "japan", "weather"]
  },
  "paris-street": {
    ...artwork(20684, "Paris Street; Rainy Day, Gustave Caillebotte"),
    summary: "Umbrellas on a wide new boulevard, painted almost life-size and cropped like a photograph.",
    tags: ["art", "painting", "paris"]
  },
  "grande-jatte": {
    ...artwork(27992, "A Sunday on La Grande Jatte, Georges Seurat"),
    summary: "Seurat's park on the Seine, built from small touches of colour that mix in the eye.",
    tags: ["art", "painting", "paris", "color"]
  },
  "the-bedroom": {
    ...artwork(28560, "The Bedroom, Vincent van Gogh"),
    summary: "The second of three paintings Van Gogh made of his room in Arles, meant to say rest through colour alone.",
    tags: ["art", "painting", "color"]
  },
  "water-lilies": {
    ...artwork(16568, "Water Lilies, Claude Monet"),
    summary: "The pond at Giverny with no horizon left: only lilies, water, and the sky reflected in it.",
    tags: ["art", "painting", "water", "garden"]
  },
  "stacks-of-wheat": {
    ...artwork(64818, "Stacks of Wheat (End of Summer), Claude Monet"),
    summary: "One of Monet's paintings of the same stacks beside his house, each at its own hour and season.",
    tags: ["art", "painting", "light"]
  },
  "hand-of-man": {
    ...artwork(66303, "The Hand of Man, Alfred Stieglitz"),
    summary: "A lone locomotive pulls into the yards under its own smoke. Stieglitz's case that a machine could be a fit subject for art.",
    tags: ["photography", "trains", "light"]
  },
  "trading-room": {
    ...artwork(156538, "Chicago Stock Exchange Trading Room, Adler & Sullivan"),
    summary: "Louis Sullivan's stencilled trading room, saved from a demolished building and put back together inside the museum.",
    tags: ["architecture", "chicago", "craft"]
  },
  "elevator-ornament": {
    ...artwork(36536, "Elevator Grille Ornament, Louis Sullivan"),
    summary: "An ornament from a Chicago department store's lift, where strict geometry grows into leaves.",
    tags: ["architecture", "chicago", "craft"]
  },
  "cherry-and-maples": {
    ...artwork(127643, "Flowering Cherry and Autumn Maples with Poem Slips, Tosa Mitsuoki"),
    summary: "A pair of gold screens where slips of old poetry hang from the branches, as if guests had just left them.",
    tags: ["art", "painting", "japan", "garden"]
  },
  "flower-clouds": {
    ...artwork(76395, "Flower Clouds, Odilon Redon"),
    summary: "Two figures drift in a sailing boat below a sky that dissolves into pastel colour.",
    tags: ["art", "color", "water"]
  },
  "tea-bowl": {
    ...artwork(20392, "Tea Bowl, Fujian, Song dynasty"),
    summary: "A dark bowl with a hare's fur glaze, made to show off the white froth of whisked tea.",
    tags: ["craft", "tea", "china"]
  },
  "basket-of-apples": {
    ...artwork(111436, "The Basket of Apples, Paul Cezanne"),
    summary: "A table whose edges refuse to line up. Cezanne paints how looking feels, not how a camera sees.",
    tags: ["art", "painting"]
  },
  "cloudy-sky": {
    ...artwork(126485, "Cloudy Sky, Mediterranean Sea, Gustave Le Gray"),
    summary: "An 1857 seascape printed from two negatives, one for the sea and one for the sky, because no single one could hold both.",
    tags: ["photography", "water", "light"]
  },
  kintsugi: {
    ...wikipedia("Kintsugi", "Kintsugi"),
    summary: "Mending broken pottery with lacquer and gold, so the repair becomes part of the object's story instead of something to hide.",
    tags: ["craft", "japan", "philosophy"],
    picture: { by: "Daderot", ...cc0, from: commons("Tea_bowl,_Korea,_Joseon_dynasty,_16th_century_AD,_Mishima-hakeme_type,_buncheong_ware,_stoneware_with_white_engobe_and_translucent,_greenish-gray_glaze,_gold_lacquer_-_Ethnological_Museum,_Berlin_-_DSC02061.JPG") }
  },
  "barcelona-pavilion": {
    ...wikipedia("Barcelona_Pavilion", "Barcelona Pavilion"),
    summary: "Mies van der Rohe and Lilly Reich's 1929 pavilion of marble, onyx and water: taken down within a year, rebuilt in 1986, and copied ever since.",
    tags: ["architecture", "design"],
    picture: { by: "Ashley Pomeroy", licence: "CC BY 3.0", licenceUrl: "https://creativecommons.org/licenses/by/3.0/", from: commons("The_Barcelona_Pavilion,_Barcelona,_2010.jpg") }
  },
  "ryoan-ji": {
    ...wikipedia("Ryōan-ji", "Ryōan-ji"),
    summary: "The Zen temple in Kyoto whose garden is fifteen stones on raked gravel, set so that you can never see all of them at once.",
    tags: ["japan", "garden", "architecture"],
    picture: { by: "DXR", ...bySa4, from: commons("Kare-sansui_zen_garden,_Ryōan-ji,_Kyoto_20190416_1.jpg") }
  },
  "big-temple": {
    ...wikipedia("Brihadisvara_Temple,_Thanjavur", "Brihadisvara Temple, Thanjavur"),
    summary: "The Chola temple Rajaraja I finished in 1010, all in granite, with a tower that still stands over Thanjavur.",
    tags: ["architecture", "india", "history"],
    picture: { by: "Rainer Halama and UnpetitproleX", ...bySa4, from: commons("Brihadisvara_Temple_during_Maha_Shivaratri-WUS03611_(edit).jpg") }
  },
  ikebana: {
    ...wikipedia("Ikebana", "Ikebana"),
    summary: "The Japanese way of arranging flowers, from temple offerings to modern schools, where empty space matters as much as the stems.",
    tags: ["craft", "japan", "garden"],
    picture: { by: "Ikenobō Senjō", ...publicDomain(commons("挿花百規-11.jpg")), from: commons("挿花百規-11.jpg") }
  },
  "book-of-tea": {
    ...standardEbook("okakura-kakuzo/the-book-of-tea", "The Book of Tea, Okakura Kakuzō"),
    summary: "A 1906 essay on tea as a way to find beauty in ordinary things, and on what East and West miss in each other.",
    tags: ["books", "tea", "japan", "philosophy"],
    picture: { by: "Standard Ebooks", ...cc0, from: "https://standardebooks.org/ebooks/okakura-kakuzo/the-book-of-tea" }
  },
  meditations: {
    ...standardEbook("marcus-aurelius/meditations/george-long", "Meditations, Marcus Aurelius"),
    summary: "A Roman emperor's notes to himself. The second book starts with how to meet difficult people before breakfast.",
    tags: ["books", "philosophy", "history"],
    picture: { by: "Standard Ebooks", ...cc0, from: "https://standardebooks.org/ebooks/marcus-aurelius/meditations/george-long" }
  },
  walden: {
    ...standardEbook("henry-david-thoreau/walden", "Walden, Henry David Thoreau"),
    summary: "Why Thoreau went to live by a pond, and his advice to keep your accounts on your thumbnail: simplify, simplify.",
    tags: ["books", "philosophy", "nature"],
    picture: { by: "Standard Ebooks", ...cc0, from: "https://standardebooks.org/ebooks/henry-david-thoreau/walden" }
  },
  "alpine-architecture": {
    url: "https://publicdomainreview.org/collection/alpine-architecture/",
    title: "Bruno Taut’s Alpine Architektur (1919)",
    site: "The Public Domain Review",
    by: "The Public Domain Review",
    ...bySa4,
    summary: "As the First World War ended, Bruno Taut drew crystal palaces across the Alps, as something for Europe to build together instead of weapons.",
    tags: ["architecture", "books", "history"],
    picture: { by: "Bruno Taut", ...publicDomain("https://publicdomainreview.org/collection/alpine-architecture/"), from: "https://publicdomainreview.org/collection/alpine-architecture/" }
  },
  earthrise: {
    url: "https://www.nasa.gov/image-article/apollo-8-earthrise/",
    title: "Apollo 8: Earthrise",
    site: "NASA",
    by: "NASA",
    ...publicDomain("https://www.nasa.gov/nasa-brand-center/images-and-media/"),
    summary: "Bill Anders' photograph of Earth coming up over the Moon, taken on Christmas Eve 1968.",
    tags: ["photography", "space"],
    picture: { by: "NASA/Bill Anders", ...publicDomain("https://www.nasa.gov/nasa-brand-center/images-and-media/"), from: "https://www.nasa.gov/image-article/apollo-8-earthrise/" }
  }
} as const satisfies Record<string, SamplePage>

export type PageName = keyof typeof pages

/** Links nobody has saved yet, for trying out a new one. */
export const linksToTry: ReadonlyArray<PageName> = ["bioluminescence", "kyoto", "web-fonts"]

const keyOf = (url: string) => normalizeUrl(url)?.key ?? url
const byUrl = new Map<string, readonly [PageName, SamplePage]>((Object.entries(pages) as Array<[PageName, SamplePage]>).map((entry) => [keyOf(entry[1].url), entry]))
export const pageAt = (url: string) => byUrl.get(keyOf(url))

/** Pictures saved on their own, all from the museum and free of any rights. */
export const images = {
  mishima: { id: 10926, title: "Mishima: Morning Mist, Utagawa Hiroshige", note: "Travellers set out before sunrise, and everything behind them is only a grey shape in the mist." },
  hamamatsu: { id: 4371, title: "Hamamatsu, Utagawa Hiroshige", note: "Horses and hats pass through a post town below its castle, on the old road from Edo to Kyoto." },
  "lamp-shade": { id: 197548, title: "Lamp shade, Tiffany", note: "Leaded glass from Tiffany's New York studio, made around 1900. The green to use for the study shelves." },
  procession: { id: 49336, title: "A procession with musicians, Mughal court", note: "Riders, an elephant and rows of courtiers, with musicians playing above the gate. Painted around 1650." },
  "swan-house-carpet": { id: 47947, title: "“Swan House” carpet, William Morris", note: "Woven in 1887 and laid in the hall of a house in Chicago. The border is as busy as the middle, but calmer." },
  cranes: { id: 21720, title: "Cranes on snow-covered pine, Katsushika Hokusai", note: "Two cranes on a pine heavy with snow, from around 1834. In Japan both of them stand for a long life." },
  "normandy-train": { id: 16571, title: "Arrival of the Normandy Train, Claude Monet", note: "Gare Saint-Lazare in 1877, where Monet painted the steam and the light more than the trains themselves." }
} as const
export type ImageName = keyof typeof images

export const noteOf = (name: ImageName) => `${images[name].note}\n\nFrom [${MUSEUM}](https://www.artic.edu/artworks/${images[name].id}), [${cc0.licence}](${cc0.licenceUrl}).`

export const pageFile = (name: PageName) => `/demo-files/pages/${name}.md`
export const pictureFile = (name: PageName | ImageName) => `/demo-files/pictures/${name}.webp`

const credit = ({ by, licence, licenceUrl }: Credit) => `${by}, [${licence}](${licenceUrl})`

export const creditOf = (page: SamplePage) =>
  [
    `*From [${page.title}](${page.url}) by ${credit(page)}. Shortened for this demo.`,
    page.picture === undefined ? "" : ` [Picture](${page.picture.from}) by ${credit(page.picture)}, resized.`,
    "*"
  ].join("")
