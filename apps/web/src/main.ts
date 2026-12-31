import { openQuickly } from "./services/Opening.ts"
import { start } from "./start.ts"

await start({ opening: openQuickly() })

/**
 * Offline reading: the service worker keeps the app and Read later, and is
 * asked to fetch Read later ahead when the app opens, comes back online, and
 * every hour it stays open.
 */
const showOffline = () => document.documentElement.toggleAttribute("data-offline", !navigator.onLine)
showOffline()
addEventListener("offline", showOffline)
addEventListener("online", showOffline)
if ("serviceWorker" in navigator) {
  const keepReadLater = () =>
    navigator.serviceWorker.ready.then((registration) => registration.active?.postMessage({ type: "keep-read-later" }), () => undefined)
  navigator.serviceWorker.register("/sw.js").then(() => setTimeout(keepReadLater, 5_000), () => undefined)
  addEventListener("online", keepReadLater)
  setInterval(keepReadLater, 60 * 60 * 1000)
}
