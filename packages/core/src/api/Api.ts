import { HttpApi, OpenApi } from "effect/http-api"
import { AdminApi } from "./AdminApi.ts"
import { SessionApi } from "./SessionApi.ts"

export class Api extends HttpApi.make("aruvi")
  .add(SessionApi)
  .add(AdminApi)
  .annotateMerge(OpenApi.annotations({
    title: "Aruvi API",
    description: "Read and organize an Aruvi library. Every request acts as the signed-in user."
  }))
{}
