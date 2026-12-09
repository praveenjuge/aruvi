import { version } from "@aruvi/core/AppConfig"
import { Config, Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { HttpClient } from "effect/http"
import { accountCommands } from "./Account.ts"
import { activityCommands } from "./Activity.ts"
import { backup } from "./Backup.ts"
import { doctor } from "./Doctor.ts"
import { folders } from "./Folders.ts"
import { itemCommands } from "./Items.ts"
import { aruvi, fail, print } from "./Root.ts"
import { Aruvi, Session } from "./Session.ts"
import { rules } from "./Rules.ts"
import { feeds } from "./Feeds.ts"
import { sync } from "./Sync.ts"
import { tags } from "./Tags.ts"

const serve = Command.make(
  "serve",
  {},
  Effect.fn("aruvi.serve")(function*() {
    // Loaded only here, so client commands start without the server's code.
    const server = yield* Effect.promise(() => import("./server/Serve.ts"))
    return yield* server.serve
  })
).pipe(
    Command.withDescription("Run the Aruvi server. Set it up with environment variables such as PORT and ARUVI_DATA_DIR.")
  )

const health = Command.make(
  "health",
  {},
  Effect.fn("aruvi.health")(function*() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4100))
    const url = `http://localhost:${port}/health`
    const response = yield* HttpClient.get(url).pipe(
      Effect.timeout("5 seconds"),
      Effect.catch(() => fail(`Aruvi isn't answering at ${url}.`))
    )
    if (response.status !== 200) return yield* fail(`Aruvi at ${url} is unhealthy (${response.status}).`)
    yield* print({ status: "ok" }, () => "Aruvi is healthy.")
  })
).pipe(
    Command.withDescription("Check that `aruvi serve` on this machine answers, on PORT. Exits with 1 when it doesn't, so Docker can use it as a health check.")
  )

export const cli = aruvi.pipe(
  Command.withSubcommands([serve, health, doctor, backup, ...accountCommands, ...itemCommands, folders, tags, rules, feeds, sync, ...activityCommands]),
  Command.provide(Aruvi.layer.pipe(Layer.provideMerge(Session.layer)))
)

export const run = Effect.flatMap(version, (version) => Command.run(cli, { version }))
