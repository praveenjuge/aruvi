import { DurableObject } from "cloudflare:workers"

/** An empty Durable Object. Each test borrows a new one, for its storage. */
export class TestObject extends DurableObject {}

export default {}
