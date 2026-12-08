import { Effect, Layer } from "effect"
import { AtomRegistry, Reactivity } from "effect/reactivity"
import { BrowserHost } from "effect/ui/html"
import { HttpLive } from "../Http.ts"
import { Aruvi } from "../Aruvi.ts"
import { Connection } from "../Connection.ts"
import { WebExtension } from "../WebExtension.ts"
import { Popup } from "./Popup.ts"

const Services = Aruvi.layer.pipe(
  Layer.provideMerge(Connection.layer),
  Layer.provideMerge(WebExtension.layer),
  Layer.provide(HttpLive)
)

const Main = Layer.suspend(() => BrowserHost.mount(Popup, {}, document.getElementById("app")!)).pipe(
  Layer.provide([Services, Reactivity.layer, AtomRegistry.layer])
)

Layer.launch(Main).pipe(Effect.runFork)
