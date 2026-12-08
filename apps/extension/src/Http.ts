import { Layer } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"

/**
 * `fetch`, without the trace headers Effect adds by default: they would make
 * every call a CORS preflight, and nothing in Aruvi reads them.
 */
export const HttpLive = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false))
)
