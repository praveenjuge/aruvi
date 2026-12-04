import { Route } from "effect/ui"

export const AppRoute = Route.union({
  Library: Route.make("/"),
  SignIn: Route.make("/login"),
  SignUp: Route.make("/signup"),
  NotFound: Route.make("/*")
})
export type AppRoute = typeof AppRoute.Type
