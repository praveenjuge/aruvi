/** What signing in can refuse with. The web app says each in the person's language, so a new one belongs here first. */
export type AuthErrorCode =
  | "EMAIL_NOT_SET_UP"
  | "INVALID_EMAIL"
  | "INVALID_EMAIL_OR_PASSWORD"
  | "INVALID_PASSWORD"
  | "INVALID_TOKEN"
  | "PASSWORD_TOO_LONG"
  | "PASSWORD_TOO_SHORT"
  | "REGISTRATION_CLOSED"
