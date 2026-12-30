import { createReadStream, existsSync, statSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { extname, join } from "node:path"
import { demo } from "./vite.ts"

export const dist = join(demo, "dist")
const kinds: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".webp": "image/webp", ".svg": "image/svg+xml", ".md": "text/plain; charset=utf-8" }

/** Answers the way the published site does, with the page for any address under `/demo`. */
export const serveDemo = async () => {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://demo")
    const file = /^\/demo(?:\/|$)/.test(pathname) ? join(dist, "demo.html") : join(dist, pathname.replace(/^\/api\/v1\/files\/(.*)$/, "/demo-files/saved/$1.webp"))
    if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end()
    response.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream" })
    createReadStream(file).pipe(response)
  })
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready))
  return { at: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }
}
