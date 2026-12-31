import { AccountsApi, Api } from "@aruvi/api/Api"
import { Authorization, CurrentUser, EXTENSION_CLIENTS, OnlyAdmin, OnlyThemselves, Themselves } from "@aruvi/api/Authorization"
import type { ActiveSession, ConnectedAgent } from "@aruvi/api/AccountApi"
import type { AdminUser } from "@aruvi/api/AdminApi"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import type { ApiToken } from "@aruvi/api/domain/Access"
import { defaultAiJobs, type InstanceAi } from "@aruvi/api/domain/AiSettings"
import type { Hosting } from "@aruvi/api/domain/Hosting"
import type { Limits } from "@aruvi/api/domain/Limits"
import { API_VERSION } from "@aruvi/api/Limits"
import { FREE_PLAN } from "@aruvi/core/ops/Hosting"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { agent } from "../sample/library.ts"
import { thePerson, you } from "./Library.ts"

const HOUR = 3_600_000
const DAY = 24 * HOUR
const MB = 1024 * 1024

/** The accounts' half of the server, with made-up people and numbers. What a visitor changes stays until they reload. */
const makeState = (version: string, now: number) => ({
  settings: { version, automaticUpdates: { on: true, url: "https://aruvi.praveenjuge.com/admin" } },
  hosting: {
    paid: false,
    resetsAt: (Math.floor(now / DAY) + 1) * DAY,
    database: { used: 212 * MB, limit: FREE_PLAN.database },
    files: { used: 1340 * MB, limit: FREE_PLAN.files },
    writes: { used: 6210, limit: FREE_PLAN.writesADay },
    ai: { used: 1874, limit: FREE_PLAN.aiADay },
    backedUpAt: now - 5 * HOUR
  } as Hosting,
  limits: { signup: "closed", filesLimit: null, aiLimit: null } as Limits,
  ai: {
    enabled: true,
    pausedUntil: null,
    jobs: defaultAiJobs,
    usage: [{ kind: "summary", requests: 64, tokens: 158_000 }, { kind: "caption", requests: 9, tokens: 14_600 }, { kind: "embedding", requests: 73, tokens: 121_000 }],
    pending: 0
  } as InstanceAi,
  users: [
    { ...you, createdAt: now - 58 * DAY, filesBytes: 412 * MB, aiToday: 640 },
    { id: "asha", email: "asha@example.com", role: "member", createdAt: now - 41 * DAY, filesBytes: 730 * MB, aiToday: 905 },
    { id: "kenji", email: "kenji@example.com", role: "member", createdAt: now - 19 * DAY, filesBytes: 186 * MB, aiToday: 329 },
    { id: "lucia", email: "lucia@example.com", role: "member", createdAt: now - 2 * DAY, filesBytes: 12 * MB, aiToday: 0 }
  ] as ReadonlyArray<typeof AdminUser.Type>,
  agents: [
    { clientId: agent.clientId, name: agent.clientName, host: "claude.ai", icon: null, connectedAt: now - 30 * DAY, lastUsedAt: now - 3 * DAY, access: "write" },
    { ...EXTENSION_CLIENTS.chromium, host: null, icon: null, connectedAt: now - 57 * DAY, lastUsedAt: now - 5 * HOUR, access: "write" }
  ] as ReadonlyArray<ConnectedAgent>,
  tokens: [{ id: "backup", name: "Weekly backup script", access: "read", createdAt: now - 33 * DAY, lastUsedAt: now - 4 * DAY }] as ReadonlyArray<ApiToken>,
  sessions: [
    { id: "here", device: "This browser", ipAddress: null, signedInAt: now - DAY, lastActiveAt: now, current: true },
    { id: "phone", device: "Safari on iPhone", ipAddress: "203.0.113.24", signedInAt: now - 21 * DAY, lastActiveAt: now - 7 * HOUR, current: false }
  ] as ReadonlyArray<ActiveSession>
})

export const startAccounts = (version: string) => {
  const state = makeState(version, Date.now())
  let made = 0
  const without = <K extends "users" | "agents" | "tokens" | "sessions">(list: K, keep: (one: (typeof state)[K][number]) => boolean, missing: string) =>
    Effect.suspend(() => {
      const left = (state[list] as ReadonlyArray<(typeof state)[K][number]>).filter(keep)
      if (left.length === state[list].length) return new NotFound({ message: missing })
      state[list] = left as (typeof state)[K]
      return Effect.void
    })

  const Session = HttpApiBuilder.group(Api, "session", (handlers) =>
    handlers.handle("get", () => Effect.succeed({ api: API_VERSION, user: you, registration: state.limits.signup, email: "ready" as const, addresses: null, linkFor: null })))

  const Account = HttpApiBuilder.group(Api, "account", (handlers) =>
    handlers
      .handle("agents", () => Effect.sync(() => state.agents))
      .handle("disconnectAgent", ({ params }) => without("agents", (one) => one.clientId !== params.clientId, "That agent isn't connected."))
      .handle("setAgentAccess", ({ params, payload }) =>
        Effect.sync(() => {
          state.agents = state.agents.map((one) => one.clientId === params.clientId ? { ...one, access: payload.access } : one)
        }))
      .handle("tokens", () => Effect.sync(() => state.tokens))
      .handle("createToken", ({ payload }) =>
        Effect.sync(() => {
          const token = { id: `token-${++made}`, name: payload.name, access: payload.access, createdAt: Date.now(), lastUsedAt: null }
          state.tokens = [token, ...state.tokens]
          return { token, secret: "aruvi_this-is-a-demo-and-opens-nothing" }
        }))
      .handle("deleteToken", ({ params }) => without("tokens", (one) => one.id !== params.id, "That token is already gone."))
      .handle("sessions", () => Effect.sync(() => state.sessions))
      .handle("signOutSession", ({ params }) => without("sessions", (one) => one.id !== params.id, "That device is already signed out."))
      .handle("signOutOtherSessions", () =>
        Effect.sync(() => {
          const count = state.sessions.length - 1
          state.sessions = state.sessions.filter((one) => one.current)
          return { count }
        })))

  const Admin = HttpApiBuilder.group(Api, "admin", (handlers) =>
    handlers
      .handle("settings", () => Effect.sync(() => state.settings))
      .handle("hosting", () => Effect.sync(() => state.hosting))
      .handle("updateHosting", ({ payload }) => Effect.sync(() => state.hosting = { ...state.hosting, paid: payload.paid, database: { ...state.hosting.database, limit: payload.paid ? null : FREE_PLAN.database } }))
      .handle("limits", () => Effect.sync(() => state.limits))
      .handle("setLimits", ({ payload }) => Effect.sync(() => state.limits = { ...state.limits, ...payload }))
      .handle("users", () => Effect.sync(() => state.users))
      .handle("deleteUser", ({ params }) =>
        params.id === you.id
          ? new BadRequest({ message: "Delete your own account from Settings." })
          : without("users", (one) => one.id !== params.id, "That account doesn't exist."))
      .handle("ai", () => Effect.sync(() => state.ai))
      .handle("setAiJobs", ({ payload: { enabled, ...jobs } }) =>
        Effect.sync(() => {
          const kept = state.ai.jobs
          return state.ai = {
            ...state.ai,
            enabled: enabled ?? state.ai.enabled,
            jobs: {
              summaries: jobs.summaries ?? kept.summaries,
              tags: jobs.tags ?? kept.tags,
              captions: jobs.captions ?? kept.captions,
              embeddings: jobs.embeddings ?? kept.embeddings
            }
          }
        }))
      .handle("backfillAi", () => Effect.sync(() => state.ai)))

  const SignedIn = Layer.mergeAll(
    Layer.succeed(Authorization, Authorization.of((httpEffect) => Effect.provideService(httpEffect, CurrentUser, { user: you, actor: thePerson }))),
    Layer.succeed(OnlyThemselves, OnlyThemselves.of(Effect.provideService(Themselves, you.id))),
    Layer.succeed(OnlyAdmin, OnlyAdmin.of(Effect.provideService(Themselves, you.id)))
  )

  return HttpRouter.toWebHandler(
    HttpApiBuilder.layer(AccountsApi).pipe(Layer.provide([Session, Account, Admin]), Layer.provide([SignedIn, HttpServer.layerServices])),
    { disableLogger: true }
  ).handler
}
