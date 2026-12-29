/**
 * Measures how fast Aruvi is, front and back, on a fresh library of 2,000
 * items. It builds the web app for release, starts Aruvi on an empty data
 * directory and a local page server for the links, fills the library, then
 * times the API and loads the app in Chromium.
 *
 *   bun run bench                      # prints a table
 *   bun run bench --out results.json   # also saves the numbers
 *
 * Numbers vary between machines and runs; compare runs on one machine.
 */
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { chromium, type BrowserContext, type CDPSession, type Page } from "@playwright/test"
import { Console, Duration, Effect, FileSystem, Layer, Option, Path, Schedule } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServerResponse } from "effect/http"
import { type ChildProcess, spawn } from "node:child_process"
import { createServer } from "node:http"
import * as NodeOs from "node:os"
import { localAruvi, localSetupPassword } from "./local.ts"

const appPort = 4191
const pagesPort = 4192
const origin = `http://localhost:${appPort}`
const notes = 1500
const links = 500
const apiRuns = 40
const pageRuns = 5

const words = ("kerning ligature baseline grid spacing contrast palette serif sans display body column margin rhythm " +
  "dosa batter rice lentil spice tempering curry recipe kitchen ferment " +
  "sqlite index query vector search ranking token parser compiler runtime " +
  "river forest mountain trail coast valley monsoon waterfall village bridge").split(" ")
const tags = ["design", "type", "food", "code", "travel", "reading", "ideas", "tools", "music", "health"]
const pick = <A>(list: ReadonlyArray<A>, n: number) => list[n % list.length]!
const sentence = (seed: number, length: number) =>
  Array.from({ length }, (_, i) => pick(words, seed * 7 + i * 13 + (seed % 5) * i)).join(" ")

/**
 * A plain article for each link, so the worker has real pages to fetch and
 * read. Each takes 100 ms, about what a real site does, and the links are
 * split across two host names so fetches from different sites can overlap.
 */
const PagesServer = HttpRouter.add(
  "GET",
  "/page/:n",
  Effect.gen(function*() {
    const params = yield* HttpRouter.params
    const n = Number(params.n)
    yield* Effect.sleep("100 millis")
    const paragraphs = Array.from({ length: 12 }, (_, i) => `<p>${sentence(n + i, 70)}.</p>`).join("")
    return HttpServerResponse.html(
      `<!doctype html><html><head><title>Article ${n}: ${sentence(n, 4)}</title>` +
        `<meta name="description" content="${sentence(n, 20)}"></head>` +
        `<body><article><h1>Article ${n}</h1>${paragraphs}</article></body></html>`
    )
  })
).pipe(
  HttpRouter.serve,
  Layer.provide([NodeHttpServer.layer(createServer, { port: pagesPort }), HttpRouter.disableLogger])
)

type Stats = { readonly median: number; readonly p95: number }
const stats = (samples: ReadonlyArray<number>): Stats => {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
  return { median: Math.round(at(0.5) * 10) / 10, p95: Math.round(at(0.95) * 10) / 10 }
}

/** Runs `effect` `n` times one after another and returns the milliseconds each took. */
const timed = <A, E, R>(n: number, effect: Effect.Effect<A, E, R>) =>
  Effect.forEach(Array.from({ length: n }), () =>
    Effect.gen(function*() {
      const start = performance.now()
      yield* effect
      return performance.now() - start
    }))

const exited = (child: ChildProcess) => new Promise<number | null>((resolve) => child.once("exit", resolve))

const run = (command: ReadonlyArray<string>, cwd: string) =>
  Effect.promise(() => exited(spawn(command[0]!, command.slice(1), { cwd, stdio: ["ignore", "ignore", "inherit"] }))).pipe(
    Effect.flatMap((code) => code === 0 ? Effect.void : Effect.die(new Error(`${command.join(" ")} exited with ${code}`)))
  )

/** Aruvi on a fresh data directory, stopped when the scope closes. */
const startAruvi = (root: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    // ARUVI_BENCH_DATA keeps the library afterwards, for looking at query plans.
    const kept = process.env.ARUVI_BENCH_DATA
    const dataDir = kept ?? (yield* fs.makeTempDirectoryScoped({ directory: NodeOs.tmpdir(), prefix: "aruvi-bench-" }))
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const [command, args, options] = localAruvi(root, { port: appPort, dataDir, reachPrivateNetworks: true })
        return spawn(command, args, { ...options, stdio: ["ignore", "ignore", "inherit"] })
      }),
      (server) => Effect.promise(() => {
        const stopped = exited(server)
        server.kill()
        return stopped
      })
    )
    const client = yield* HttpClient.HttpClient
    yield* client.get(`${origin}/health`).pipe(
      Effect.flatMap((r) => r.status < 500 ? Effect.void : Effect.fail(r)),
      Effect.retry(Schedule.spaced("200 millis").pipe(Schedule.upTo({ times: 100 })))
    )
  })

/** An HTTP client that keeps the session cookie and sends the origin header auth wants. */
const signedInClient = Effect.gen(function*() {
  const base = yield* HttpClient.HttpClient
  let cookie = ""
  const client = base.pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.prependUrl(origin),
        HttpClientRequest.setHeader("origin", origin),
        cookie === "" ? (r) => r : HttpClientRequest.setHeader("cookie", cookie)
      )
    ),
    HttpClient.filterStatusOk
  )
  const email = `bench-${Date.now()}@aruvi.test`
  const response = yield* HttpClientRequest.post("/api/auth/sign-up/email").pipe(
    HttpClientRequest.bodyJson({ email, password: "a-long-bench-password", name: "Bench", setupPassword: localSetupPassword }),
    Effect.flatMap(client.execute)
  )
  const setCookie = response.headers["set-cookie"]
  cookie = (Array.isArray(setCookie) ? setCookie : String(setCookie ?? "").split(/,(?=\s*[\w.-]+=)/))
    .map((part: string) => part.split(";")[0]!.trim()).filter((part: string) => part.includes("=")).join("; ")
  const json = (method: "GET" | "POST" | "PATCH", path: string, body?: unknown) =>
    (body === undefined
      ? client.execute(HttpClientRequest.make(method)(path))
      : HttpClientRequest.make(method)(path).pipe(HttpClientRequest.bodyJson(body), Effect.flatMap(client.execute))
    ).pipe(Effect.flatMap((r) => r.json))
  return { client, cookie: () => cookie, json }
})

/** Fills the library: folders, notes with tags, and links to the local page server. */
const seed = (api: Effect.Success<typeof signedInClient>) =>
  Effect.gen(function*() {
    const folderIds: Array<string> = []
    for (const name of ["Design", "Recipes", "Reading", "Code", "Trips"]) {
      const created = (yield* api.json("POST", "/api/v1/folders", { name })) as { folder: { id: string } }
      folderIds.push(created.folder.id)
    }
    yield* Effect.forEach(Array.from({ length: notes }, (_, n) => n), (n) =>
      api.json("POST", "/api/v1/items/notes", {
        note: `# ${sentence(n, 3)} ${n}\n\n${sentence(n, 60)}\n\n${sentence(n + 1, 40)}`,
        tags: [pick(tags, n), pick(tags, n * 3 + 1)],
        ...(n % 3 === 0 ? { folderId: pick(folderIds, n) } : {})
      }), { concurrency: 8, discard: true })
    const bookmarks = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>` +
      Array.from({ length: links }, (_, n) => `<DT><A HREF="http://${n % 2 === 0 ? "127.0.0.1" : "localhost"}:${pagesPort}/page/${n}">Article ${n}</A>`).join("\n") +
      `</DL><p>`
    const form = new FormData()
    form.append("file", new Blob([bookmarks], { type: "text/html" }), "bookmarks.html")
    const start = performance.now()
    yield* api.client.execute(HttpClientRequest.post("/api/v1/items/import").pipe(HttpClientRequest.bodyFormData(form)))
    // The worker fetches each link in the background; wait until none is pending.
    const statuses = Effect.gen(function*() {
      const counts: Record<string, number> = {}
      for (let offset = 0; offset < links; offset += 200) {
        const page = (yield* api.json("GET", `/api/v1/items?q=type:link&limit=200&offset=${offset}`)) as { items: ReadonlyArray<{ fetchStatus: string }> }
        for (const item of page.items) counts[item.fetchStatus] = (counts[item.fetchStatus] ?? 0) + 1
      }
      return counts
    })
    const done = yield* statuses.pipe(
      Effect.filterOrFail((counts) => (counts.pending ?? 0) === 0 && (counts.ok ?? 0) + (counts.failed ?? 0) >= links),
      Effect.retry(Schedule.spaced("250 millis").pipe(Schedule.upTo({ times: 2400 })))
    )
    return { linksFetchedSeconds: Math.round((performance.now() - start) / 100) / 10, fetchStatuses: done }
  })

const apiBench = (api: Effect.Success<typeof signedInClient>) =>
  Effect.gen(function*() {
    const get = (path: string) => api.client.get(path).pipe(Effect.flatMap((r) => r.arrayBuffer))
    const endpoints: Record<string, string> = {
      "list first page": "/api/v1/items?state=active&offset=0&limit=60",
      "search a word": "/api/v1/items?q=kerning&state=active&offset=0&limit=60",
      "search a tag": "/api/v1/items?q=tag:design&state=active&offset=0&limit=60",
      "search tag + word": "/api/v1/items?q=tag:food%20dosa&state=active&offset=0&limit=60",
      "list page 10": "/api/v1/items?state=active&offset=540&limit=60",
      folders: "/api/v1/folders",
      tags: "/api/v1/tags",
      settings: "/api/v1/me/settings"
    }
    const results: Record<string, Stats & { readonly bytes: number }> = {}
    for (const [name, path] of Object.entries(endpoints)) {
      const body = yield* get(path)
      results[name] = { ...stats(yield* timed(apiRuns, get(path))), bytes: body.byteLength }
    }
    let n = 0
    results["save a note"] = {
      ...stats(yield* timed(apiRuns, Effect.suspend(() => api.json("POST", "/api/v1/items/notes", { note: `Bench note ${n++}` })))),
      bytes: 0
    }
    return results
  })

/** Bytes over the wire for one page load, read from Chrome's network events. */
const watchBytes = (cdp: CDPSession) => {
  const total = { transferred: 0, decoded: 0, requests: 0 }
  cdp.on("Network.loadingFinished", (event) => {
    total.transferred += event.encodedDataLength
    total.requests += 1
  })
  cdp.on("Network.dataReceived", (event) => {
    total.decoded += event.dataLength
  })
  return total
}

const throttled = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 }

const firstCard = (page: Page) => page.locator(".item h3").first().waitFor()

const frontendBench = (cookie: string) =>
  Effect.gen(function*() {
    const browser = yield* Effect.acquireRelease(Effect.promise(() => chromium.launch()), (b) => Effect.promise(() => b.close()))
    const cookies = cookie.split("; ").map((pair) => {
      const at = pair.indexOf("=")
      return { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin }
    })
    const freshPage = Effect.acquireRelease(
      Effect.promise(async () => {
        const context: BrowserContext = await browser.newContext({ viewport: { width: 1360, height: 860 } })
        await context.addCookies(cookies)
        const page = await context.newPage()
        const cdp = await context.newCDPSession(page)
        await cdp.send("Network.enable")
        await cdp.send("Performance.enable")
        return { context, page, cdp }
      }),
      ({ context }) => Effect.promise(() => context.close())
    )
    const load = (throttle: boolean) =>
      Effect.scoped(Effect.gen(function*() {
        const { page, cdp } = yield* freshPage
        if (throttle) yield* Effect.promise(() => cdp.send("Network.emulateNetworkConditions", throttled))
        const bytes = watchBytes(cdp)
        const start = performance.now()
        yield* Effect.promise(() => page.goto(origin))
        yield* Effect.promise(() => firstCard(page))
        const ms = performance.now() - start
        const metrics = yield* Effect.promise(() => cdp.send("Performance.getMetrics"))
        const metric = (name: string) => metrics.metrics.find((m) => m.name === name)?.value ?? 0
        return { ms, ...bytes, scriptMs: metric("ScriptDuration") * 1000, heapMb: metric("JSHeapUsedSize") / 1024 / 1024 }
      }))
    const cold = yield* Effect.forEach(Array.from({ length: pageRuns }), () => load(false))
    const slow = yield* Effect.forEach(Array.from({ length: 3 }), () => load(true))

    const interactions = yield* Effect.scoped(Effect.gen(function*() {
      const { page } = yield* freshPage
      yield* Effect.promise(() => page.goto(origin).then(() => firstCard(page)))
      const warm = yield* timed(pageRuns, Effect.promise(() => page.reload().then(() => firstCard(page))))
      const search = yield* Effect.forEach(Array.from({ length: pageRuns }), () => Effect.promise(async () => {
        await page.goto(origin)
        await firstCard(page)
        const started = performance.now()
        await page.getByLabel("Search your library").fill("waterfall monsoon")
        await page.locator(".item h3", { hasText: /waterfall|monsoon/ }).first().waitFor()
        return performance.now() - started
      }))
      const open = yield* Effect.forEach(Array.from({ length: pageRuns }), () => Effect.promise(async () => {
        await page.goto(origin)
        await firstCard(page)
        const title = (await page.locator(".item h3").first().textContent())?.trim() ?? ""
        const started = performance.now()
        await page.locator(".item h3 a").first().click()
        await page.getByRole("heading", { level: 1, name: title }).waitFor()
        return performance.now() - started
      }))
      return { warm, search, open }
    }))

    return {
      "cold load, ms": stats(cold.map((r) => r.ms)),
      "cold load on slow 4G, ms": stats(slow.map((r) => r.ms)),
      "cold load, KB transferred": Math.round(cold[0]!.transferred / 1024),
      "cold load, KB decoded": Math.round(cold[0]!.decoded / 1024),
      "cold load, requests": cold[0]!.requests,
      "cold load, script ms": stats(cold.map((r) => r.scriptMs)),
      "JS heap after load, MB": Math.round(cold[0]!.heapMb * 10) / 10,
      "warm reload, ms": stats(interactions.warm),
      "search to results, ms": stats(interactions.search),
      "open an item, ms": stats(interactions.open)
    }
  })

const assetSizes = (dist: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const files = yield* fs.readDirectory(path.join(dist, "assets"))
    const sizes = { js: 0, css: 0, jsFiles: 0 }
    for (const file of files) {
      const { size } = yield* fs.stat(path.join(dist, "assets", file))
      if (file.endsWith(".js")) {
        sizes.js += Number(size)
        sizes.jsFiles += 1
      }
      if (file.endsWith(".css")) sizes.css += Number(size)
    }
    return { "all JS, KB": Math.round(sizes.js / 1024), "JS files": sizes.jsFiles, "all CSS, KB": Math.round(sizes.css / 1024) }
  })

const main = Effect.gen(function*() {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const root = path.resolve(import.meta.dirname, "../..")
  const dist = path.join(root, "apps/web/dist")
  yield* Console.log("Building the web app…")
  yield* run(["bun", "run", "apps/web/scripts/build.ts"], root)
  const bundle = yield* assetSizes(dist)

  yield* Layer.launch(PagesServer).pipe(Effect.forkScoped)
  yield* startAruvi(root)
  const api = yield* signedInClient
  yield* Console.log(`Filling the library with ${notes} notes and ${links} links…`)
  const worker = yield* seed(api)
  yield* Console.log("Timing the API…")
  const backend = yield* apiBench(api)
  yield* Console.log("Loading the app in Chromium…")
  const frontend = yield* frontendBench(api.cookie())

  const results = { bundle, worker, backend, frontend }
  yield* Console.log(JSON.stringify(results, null, 2))
  const out = process.argv.indexOf("--out")
  const file = Option.fromNullishOr(out >= 0 ? process.argv[out + 1] : undefined)
  if (Option.isSome(file)) yield* fs.writeFileString(path.resolve(file.value), JSON.stringify(results, null, 2))
}).pipe(Effect.scoped, Effect.timeout(Duration.minutes(20)))

Effect.runPromise(main.pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)))).then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  }
)
