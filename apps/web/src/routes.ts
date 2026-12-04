import { Route } from "effect/ui"

export const AppRoute = Route.union({
  Home: Route.make("/"),
  About: Route.make("/about"),
  NotFound: Route.make("/*")
})
