import { Context } from "effect"

export class Owner extends Context.Service<Owner, { readonly userId: string }>()("aruvi/Owner") {}
