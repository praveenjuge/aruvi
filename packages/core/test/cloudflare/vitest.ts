/* oxlint-disable effecttsgo/any-unknown-in-error-context -- wraps tests of every shape */
import { env } from "cloudflare:workers"
import { runInDurableObject } from "cloudflare:test"
import type { Vitest } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { TestClock, TestConsole } from "effect/testing"
// The real package. `@effect/vitest` itself points here while testing on Cloudflare.
import * as Real from "effect-vitest"
import { DurableStorage } from "../../src/platform/Cloudflare.ts"

/**
 * `@effect/vitest` for Cloudflare's runtime: the same tests, each run inside a
 * new Durable Object, so its services get that object's SQLite and storage.
 * A `layer` is built for every test, whatever its options say.
 */
export * from "effect-vitest"

const TestServices = Layer.mergeAll(TestConsole.layer, TestClock.layer())

const inObject = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.promise(() =>
    runInDurableObject(env.TEST_OBJECT.get(env.TEST_OBJECT.newUniqueId()), (_, state) =>
      Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestServices), Effect.provideService(DurableStorage, state.storage))))
  )

/** Tests that keep files on a disk, which a Durable Object doesn't have. They move over with R2. */
const needDisk = new Set([
  "reads a scanned PDF with AI, then summarizes what it says; a PDF with text isn't sent",
  "saves an uploaded PDF and makes its text searchable",
  "counts a person's files and trash in their storage",
  "turns a saved link to a PDF into a PDF item",
  "uploads a link's cover, keeps it through undo and redo, and removes it with the link",
  "removes stored files when their items are deleted for good",
  "keeps a self-contained copy of a saved page without its scripts",
  "keeps one copy a day, the newest few, each a whole database"
])

type Body = (...args: ReadonlyArray<any>) => Effect.Effect<any, any, any>

const methods = (services: Layer.Layer<any, any>) => {
  const run = (self: Body): Body => (...args) =>
    inObject(self(...args).pipe(Effect.provide(services.pipe(Layer.provideMerge(TestServices)))))
  const effect = Object.assign(
    (name: string, self: Body, options?: any) => Real.it.effect.skipIf(needDisk.has(name))(name, run(self), options),
    {
      prop: (name: string, arbitraries: any, self: Body, options?: any) => Real.it.effect.prop(name, arbitraries, run(self) as any, options)
    }
  )
  return Object.assign((...args: Parameters<typeof Real.it>) => Real.it(...args), { effect, prop: Real.it.prop })
}

export const it = methods(Layer.empty as unknown as Layer.Layer<any, any>) as unknown as Vitest.Methods

export const layer = (services: Layer.Layer<any, any>) => (...args: [name: string, block: (it: any) => void] | [block: (it: any) => void]) =>
  args.length === 1 ? args[0](methods(services)) : Real.describe(args[0], () => args[1](methods(services)))
