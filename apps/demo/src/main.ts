import { pretendAddress } from "../../web/src/services/Address.ts"
import { start } from "../../web/src/start.ts"
import { showBar } from "./Bar.ts"
import { startServer } from "./Server.ts"
import { strings } from "./strings.ts"
import { at, url } from "virtual:sample-library"

const BASE = "/demo"

const run = async () => {
  const zipped = (await fetch(url)).body!
  await startServer({ at, bytes: new Uint8Array(await new Response(zipped.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) })
  pretendAddress("https://aruvi.example.com")
  await start({ base: BASE })
  showBar(BASE)
}

run().catch((error: unknown) => {
  console.error(error)
  document.getElementById("cover")?.remove()
  document.getElementById("app")!.textContent = strings.failed
})
