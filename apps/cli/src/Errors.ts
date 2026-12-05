import { Schema } from "effect"
import { CliError } from "effect/cli"

// Why a command couldn't talk to Aruvi. Each error says in one line what
// happened and what to do; `Command.run` prints that line and exits with 1.

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()("NotSignedIn", {}) {
  override get message() {
    return "You're not signed in. Run `aruvi login <url>` first."
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

/** The saved sign-in couldn't be read, saved or removed. */
export class ConfigFileFailed extends Schema.TaggedError<ConfigFileFailed>()("ConfigFileFailed", {
  path: Schema.String,
  action: Schema.Literals(["read", "save", "remove"])
}) {
  override get message() {
    switch (this.action) {
      case "read":
        return `Couldn't read ${this.path}. Run \`aruvi login <url>\` to sign in again.`
      case "save":
        return `Couldn't save your sign-in to ${this.path}.`
      case "remove":
        return `Couldn't remove ${this.path}.`
    }
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

/** The sign-in ran out and couldn't be refreshed, or the server turned it down. */
export class SignInRejected extends Schema.TaggedError<SignInRejected>()("SignInRejected", {
  reason: Schema.Literals(["expired", "rejected"])
}) {
  override get message() {
    return this.reason === "expired"
      ? "Your sign-in has run out. Run `aruvi login` to sign in again."
      : "Aruvi didn't accept your sign-in. Run `aruvi login` to sign in again."
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

/** The address didn't answer, answered like something else, or doesn't let apps sign in. */
export class Unreachable extends Schema.TaggedError<Unreachable>()("Unreachable", {
  url: Schema.String,
  reason: Schema.Literals(["offline", "not-aruvi", "no-agents", "other-version"])
}) {
  override get message() {
    switch (this.reason) {
      case "offline":
        return `Couldn't reach ${this.url}. Is Aruvi running there?`
      case "not-aruvi":
        return `${this.url} didn't answer like an Aruvi server.`
      case "no-agents":
        return `${this.url} doesn't let apps sign in. Aruvi needs HTTPS for that, or localhost.`
      case "other-version":
        return `${this.url} answered in a way this CLI doesn't understand. Is it the same version as the CLI?`
    }
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

/** Aruvi turned down a request, and says why. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {
  override get message() {
    return this.reason
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

export type AruviError = NotSignedIn | ConfigFileFailed | SignInRejected | Unreachable | Refused
