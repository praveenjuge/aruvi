/**
 * Records the README's demo from the real app: paste a link, search inside it,
 * let an agent save something, and undo it. Saves an animated WebP to
 * apps/docs/public/screenshots. Needs ffmpeg with libwebp.
 *
 *   pnpm --dir apps/docs recording
 */
import { spawnSync } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import { out, withSampleLibrary } from "./library.ts"

const width = 1200
const height = 720
const captionHeight = 60
const framesPerSecond = 12

/** A picture that stays on screen until the next one, by its time in seconds. */
interface Picture {
  readonly at: number
  readonly file: string
}

/** What ffmpeg reads to show each picture for as long as it was on screen. */
const timeline = (pictures: ReadonlyArray<Picture>, end: number) =>
  ["ffconcat version 1.0", ...pictures.flatMap(({ at, file }, i) => [
    `file '${file}'`, `duration ${Math.max(0.001, (pictures[i + 1]?.at ?? end) - at).toFixed(3)}`
  ]), `file '${pictures.at(-1)!.file}'`].join("\n")

await withSampleLibrary({ port: 4191, width, height, scale: 1 }, async ({ browser, origin, page }) => {
  const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-recording-"))
  const save = (name: string, bytes: Buffer) => {
    NodeFs.writeFileSync(NodePath.join(dir, name), bytes)
    return name
  }

  // An agent, signed in the way the `aruvi` command does it.
  const post = async (path: string, fields: Record<string, string>) =>
    (await fetch(origin + path, { method: "POST", body: new URLSearchParams(fields) })).json() as Promise<Record<string, string>>
  const code = await post("/api/auth/device/code", { client_id: "aruvi-cli", scope: "openid profile email offline_access", resource: `${origin}/api/v1` })
  await page.request.get(`${origin}/api/auth/device?user_code=${code.user_code}`)
  await page.request.post(`${origin}/api/auth/device/approve`, { headers: { origin }, data: { userCode: code.user_code } })
  const { access_token } = await post("/api/auth/oauth2/token", {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code!, client_id: "aruvi-cli", resource: `${origin}/api/v1`
  })

  // Playwright's mouse is invisible, so draw one.
  await page.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => {
      const cursor = document.createElement("div")
      cursor.innerHTML = `<svg width="22" height="22" viewBox="0 0 22 22"><path d="M4 2l13 8-6 1.4L8 17z" fill="#111" stroke="#fff" stroke-width="1.5"/></svg>`
      cursor.style.cssText = "position:fixed;left:-4px;top:-2px;z-index:99999;pointer-events:none;transform:translate(700px,420px)"
      document.body.append(cursor)
      addEventListener("mousemove", ({ clientX, clientY }) => { cursor.style.transform = `translate(${clientX}px,${clientY}px)` })
    })
  })
  await page.goto(origin)
  await page.getByText("Dosa batter").first().waitFor()
  await page.mouse.move(700, 420)
  await page.waitForTimeout(1000)

  // Chromium sends a frame whenever the page changes.
  const frames: Array<Picture> = []
  const chrome = await page.context().newCDPSession(page)
  chrome.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ at: metadata.timestamp ?? Date.now() / 1000, file: save(`frame-${String(frames.length).padStart(5, "0")}.png`, Buffer.from(data, "base64")) })
    void chrome.send("Page.screencastFrameAck", { sessionId })
  })
  const captions: Array<Picture> = []
  const captionPage = await browser.newPage({ viewport: { width, height: captionHeight } })
  const say = async (text: string) => {
    const at = Date.now() / 1000
    await captionPage.setContent(`<body style="margin:0;height:${captionHeight}px;display:grid;place-items:center;background:#2b7a3d;color:#fff;font:600 22px system-ui,sans-serif">${text}</body>`)
    captions.push({ at, file: save(`caption-${captions.length}.png`, await captionPage.screenshot()) })
  }
  const pause = (ms: number) => page.waitForTimeout(ms)
  const click = async (target: ReturnType<typeof page.locator>) => {
    const box = (await target.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 })
    await pause(250)
    await page.mouse.down()
    await page.mouse.up()
  }

  await say("Paste a link anywhere to save it")
  await chrome.send("Page.startScreencast", { format: "png" })
  await pause(1300)
  await page.evaluate(() => {
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", "https://developers.cloudflare.com/durable-objects/")
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }))
  })
  await page.getByRole("link", { name: "Cloudflare Durable Objects" }).first().waitFor()
  await pause(2200)

  await say("Search the full text of every page")
  await click(page.getByRole("searchbox").first())
  await page.keyboard.type("tokenizer", { delay: 90 })
  await pause(1500)
  await click(page.getByRole("link", { name: "SQLite FTS5 Extension" }).first())
  await page.getByRole("heading", { level: 1, name: "SQLite FTS5 Extension" }).waitFor()
  await pause(1800)

  await say("Your AI agents save here too")
  await click(page.getByRole("link", { name: "Everything" }).first())
  await pause(1000)
  const title = "Waterfalls near Coimbatore"
  const response = await fetch(`${origin}/api/v1/items/notes`, {
    method: "POST",
    headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ note: `# ${title}\n\nSiruvani, Vaideki and Monkey Falls make a good weekend.`, tags: ["travel"], reason: "You asked me to keep the weekend trip research" })
  })
  if (!response.ok) throw new Error(`The agent couldn't save: ${response.status} ${await response.text()}`)
  await page.getByText(title).first().waitFor()
  await pause(2400)

  await say("See what they did, and undo anything")
  await click(page.getByRole("link", { name: "Settings" }).first())
  await pause(500)
  await click(page.getByRole("link", { name: "Activity" }).first())
  await page.getByText(title).first().waitFor()
  await pause(1700)
  await click(page.getByRole("button", { name: "Undo" }).first())
  await pause(2200)
  await chrome.send("Page.stopScreencast")

  const end = Date.now() / 1000
  NodeFs.writeFileSync(NodePath.join(dir, "frames.txt"), timeline(frames, end))
  NodeFs.writeFileSync(NodePath.join(dir, "captions.txt"), timeline([{ ...captions[0]!, at: frames[0]!.at }, ...captions.slice(1)], end))
  const file = NodePath.join(out, "demo.webp")
  const { status } = spawnSync("ffmpeg", [
    "-loglevel", "error", "-y", "-f", "concat", "-i", "captions.txt", "-f", "concat", "-i", "frames.txt",
    "-filter_complex", `[0]fps=${framesPerSecond}[caption];[1]fps=${framesPerSecond},scale=${width}:${height}[app];[caption][app]vstack=shortest=1`,
    "-c:v", "libwebp_anim", "-quality", "85", "-compression_level", "6", "-loop", "0", file
  ], { cwd: dir, stdio: "inherit" })
  if (status !== 0) throw new Error("ffmpeg couldn't make the recording.")
  NodeFs.rmSync(dir, { recursive: true, force: true })
  console.log(`Saved ${file}, ${(NodeFs.statSync(file).size / 1e6).toFixed(1)} MB and ${(end - frames[0]!.at).toFixed(0)} seconds`)
})
