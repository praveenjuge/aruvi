/* oxlint-disable effecttsgo/any-unknown-in-error-context -- wraps tests of every shape */
import { env } from "cloudflare:workers"
import { runInDurableObject } from "cloudflare:test"
import type { Vitest } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { TestClock, TestConsole } from "effect/testing"
// The real package. `@effect/vitest` itself points here while testing on Cloudflare.
import * as Real from "effect-vitest"
import { makeWorkersAi, WorkersAi } from "../../src/ai/WorkersAi.ts"
import { Hosting } from "../../src/ops/Hosting.ts"
import { DurableStorage, FilesBucket } from "../../src/Platform.ts"
import { WriteQuota } from "../../src/WriteQuota.ts"
import { toMarkdown } from "../pdf.ts"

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
      Effect.runPromise(Effect.scoped(effect).pipe(
        Effect.provide(TestServices),
        Effect.provideService(DurableStorage, state.storage),
        Effect.provideService(FilesBucket, env.FILES),
        Effect.provideService(WorkersAi, makeWorkersAi({ run: async () => new Response("No AI here.", { status: 400 }), toMarkdown })),
        Effect.provideService(WriteQuota, WriteQuota.of({ left: () => Number.POSITIVE_INFINITY, resetsAt: () => 0 })),
        // Never backs up, since no alarm runs here.
        Effect.provideService(Hosting, { backUp: async () => false } as Hosting["Service"])
      )))
  )

type Body = (...args: ReadonlyArray<any>) => Effect.Effect<any, any, any>

const methods = (services: Layer.Layer<any, any>) => {
  const run = (self: Body): Body => (...args) =>
    inObject(self(...args).pipe(Effect.provide(services.pipe(Layer.provideMerge(TestServices)))))
  const effect = Object.assign(
    (name: string, self: Body, options?: any) => Real.it.effect(name, run(self), options),
    {
      prop: (name: string, arbitraries: any, self: Body, options?: any) => Real.it.effect.prop(name, arbitraries, run(self) as any, options)
    }
  )
  return Object.assign((...args: Parameters<typeof Real.it>) => Real.it(...args), { effect, prop: Real.it.prop })
}

export const it = methods(Layer.empty as unknown as Layer.Layer<any, any>) as unknown as Vitest.Methods

export const layer = (services: Layer.Layer<any, any>) => (...args: [name: string, block: (it: any) => void] | [block: (it: any) => void]) =>
  args.length === 1 ? args[0](methods(services)) : Real.describe(args[0], () => args[1](methods(services)))
