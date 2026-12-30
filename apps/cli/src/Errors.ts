import { Schema } from "effect"
import { CliError } from "effect/cli"

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()("NotSignedIn", {}) {
  override get message() {
    return "You're not signed in. Run `aruvi login <url>` first."
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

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

export class Unreachable extends Schema.TaggedError<Unreachable>()("Unreachable", {
  url: Schema.String,
  reason: Schema.Literals(["offline", "not-aruvi", "other-version"])
}) {
  override get message() {
    switch (this.reason) {
      case "offline":
        return `Couldn't reach ${this.url}. Is Aruvi running there?`
      case "not-aruvi":
        return `${this.url} didn't answer like an Aruvi server.`
      case "other-version":
        return `${this.url} answered in a way this CLI doesn't understand. Is it the same version as the CLI?`
    }
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

export class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {
  override get message() {
    return this.reason
  }
  override get [CliError.userMessage]() {
    return this.message
  }
}

export type AruviError = NotSignedIn | ConfigFileFailed | SignInRejected | Unreachable | Refused
