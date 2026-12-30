import { Context } from "effect"

/** Whose library this is. Each person's is a database of its own. */
export class Owner extends Context.Service<Owner, { readonly userId: string }>()("aruvi/Owner") {}
