import { Context } from "effect"

export class Backups extends Context.Service<Backups, {
  readonly make: () => Promise<void>
  readonly due: () => number
}>()("aruvi/Backups") {}
