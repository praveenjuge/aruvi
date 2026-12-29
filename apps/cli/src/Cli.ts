import { Layer } from "effect"
import { Command } from "effect/cli"
import { accountCommands } from "./Account.ts"
import { activityCommands } from "./Activity.ts"
import { folders } from "./Folders.ts"
import { itemCommands } from "./Items.ts"
import { aruvi } from "./Root.ts"
import { Aruvi, Session } from "./Session.ts"
import { rules } from "./Rules.ts"
import { feeds } from "./Feeds.ts"
import { sync } from "./Sync.ts"
import { tags } from "./Tags.ts"
import packageJson from "../../../package.json" with { type: "json" }

export const cli = aruvi.pipe(
  Command.withSubcommands([...accountCommands, ...itemCommands, folders, tags, rules, feeds, sync, ...activityCommands]),
  Command.provide(Aruvi.layer.pipe(Layer.provideMerge(Session.layer)))
)

export const run = Command.run(cli, { version: packageJson.version })
