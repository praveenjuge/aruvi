/** Every string the web app shows, in one place so translation is easy later. */
export const strings = {
  appName: "Aruvi",
  loading: "Loading…",
  skipToContent: "Skip to content",
  auth: {
    signInTitle: "Sign in to Aruvi",
    signInIntro: "Your library is waiting.",
    signUpTitle: "Create your account",
    signUpIntro: "Save links, notes, images and PDFs. Share the library with your agents.",
    firstRunTitle: "Welcome to Aruvi",
    firstRunIntro: "Create the first account. It becomes this install's admin.",
    name: "Name",
    email: "Email",
    password: "Password",
    passwordHint: "At least 10 characters.",
    signIn: "Sign in",
    signingIn: "Signing in…",
    signUp: "Create account",
    signingUp: "Creating account…",
    passkey: "Sign in with a passkey",
    or: "or",
    noAccount: "New here?",
    createOne: "Create an account",
    haveAccount: "Already have an account?",
    signInInstead: "Sign in",
    signupClosed: "Sign-ups are turned off on this Aruvi. Ask the admin for an account.",
    genericError: "Something went wrong. Please try again.",
    signOut: "Sign out"
  },
  notFound: {
    title: "Page not found",
    body: "This page doesn't exist.",
    back: "Back to your library"
  }
} as const
