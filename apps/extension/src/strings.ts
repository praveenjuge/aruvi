/** Every word the extension shows. Short, plain and warm, like the app. */
export const strings = {
  appName: "Aruvi",
  description: "Save the page you're on to your Aruvi.",
  menu: {
    page: "Save page to Aruvi",
    link: "Save link to Aruvi",
    image: "Save image to Aruvi",
    selection: "Save selection to Aruvi as a note"
  },
  badge: {
    saved: "Saved to Aruvi",
    failed: (message: string) => `Couldn't save: ${message}`,
    connect: "Connect Aruvi first"
  },
  connect: {
    title: "Connect your Aruvi",
    hint: "Approve the extension in Aruvi, and it saves the page you're on.",
    address: "Your Aruvi's address",
    placeholder: "aruvi.example.com",
    button: "Connect",
    waitingTitle: "Approve in Aruvi",
    waiting: (code: string) => `Check the tab that opened shows ${code}, then choose Connect.`,
    cancel: "Cancel"
  },
  saved: {
    saving: "Saving…",
    saved: "Saved",
    savedAgain: "Saved again",
    undo: "Undo",
    undone: "Removed from Aruvi",
    undoneAgain: "Undone",
    saveAgain: "Save again",
    folder: "Folder",
    noFolder: "No folder",
    tags: "Tags",
    addTag: "Add a tag",
    removeTag: (name: string) => `Remove ${name}`,
    note: "Note",
    notePlaceholder: "Why you saved it…",
    saveNote: "Save note",
    noteSaved: "Note saved",
    open: "Open in Aruvi"
  },
  cantSave: {
    title: "Nothing to save here",
    hint: "Aruvi saves web pages. Open one and try again."
  },
  imports: {
    button: "Import bookmarks",
    importing: "Importing bookmarks…",
    title: "Bookmarks imported",
    undone: "Import undone",
    denied: "Aruvi needs your permission to read this browser's bookmarks.",
    none: "This browser has no bookmarks to import."
  },
  account: {
    disconnect: "Disconnect",
    signedInAs: (email: string, host: string) => `${email} on ${host}`
  },
  errors: {
    title: "That didn't save",
    retry: "Try again",
    unreachable: (url: string) => `Couldn't reach ${url}. Check the address and your connection.`,
    noAgents: (url: string) => `${url} doesn't take sign-ins from apps. It needs HTTPS.`,
    notAruvi: (url: string) => `${url} doesn't look like an Aruvi.`,
    refused: (error: string) => `Aruvi turned the sign-in down: ${error}`,
    badAddress: "That doesn't look like a web address.",
    expired: "The code ran out. Connect again.",
    denied: "The sign-in was turned down.",
    signedOut: "The extension was disconnected. Connect again to keep saving.",
    notConnected: "Connect your Aruvi to save pages.",
    unknown: "Something went wrong. Try again."
  }
} as const
