import { Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { accountCommands } from "./Account.ts"
import { activityCommands } from "./Activity.ts"
import { folders } from "./Folders.ts"
import { itemCommands } from "./Items.ts"
import { aruvi } from "./Root.ts"
import { Aruvi, Session } from "./Session.ts"
import { tags } from "./Tags.ts"

const serve = Command.make("serve", {}, () =>
  // Loaded only here, so client commands start without the server's code.
  Effect.flatMap(Effect.promise(() => import("@aruvi/server/Serve")), (server) => server.serve)).pipe(
    Command.withDescription("Run the Aruvi server. Set it up with environment variables such as PORT and ARUVI_DATA_DIR.")
  )

export const cli = aruvi.pipe(
  Command.withSubcommands([serve, ...accountCommands, ...itemCommands, folders, tags, ...activityCommands]),
  Command.provide(Aruvi.layer.pipe(Layer.provideMerge(Session.layer)))
)

export const version = process.env.ARUVI_VERSION ?? "dev"

export const run = Command.run(cli, { version })
