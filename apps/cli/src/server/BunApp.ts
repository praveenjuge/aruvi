import { Address } from "@aruvi/core/Address"
import { Layer } from "effect"
import { AddressServices, CoreServices, ServerRoutes } from "./App.ts"
import { MetricsRoute } from "./http/MetricsRoute.ts"
import { ProxyHeaders } from "./http/ProxyHeaders.ts"
import { Compression } from "./http/ResponseMiddleware.ts"
import { WebRoutes } from "./http/WebRoutes.ts"

/** Every HTTP route `aruvi serve` answers, the web app included. */
export const Routes = Layer.mergeAll(ServerRoutes, MetricsRoute, WebRoutes, ProxyHeaders, Compression)

/** The services behind the routes, at the one address in `AppConfig`. */
export const Services = AddressServices.pipe(Layer.provideMerge(CoreServices), Layer.provideMerge(Address.layer))
