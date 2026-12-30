import { strings } from "./strings.ts"

const colors = { saved: "#2b7a3b", failed: "#c42b1c" }

/** Shows on the button how a save went. A tab that closed meanwhile has no button, which is fine. */
const setBadge = (tabId: number | undefined, text: string, color: string, title: string) => {
  const tab = tabId === undefined ? {} : { tabId }
  return Promise.allSettled([
    chrome.action.setBadgeText({ text, ...tab }),
    chrome.action.setBadgeBackgroundColor({ color, ...tab }),
    chrome.action.setTitle({ title, ...tab })
  ])
}

export const showSavedBadge = (tabId: number | undefined) => setBadge(tabId, "✓", colors.saved, strings.badge.saved)
export const showFailedBadge = (tabId: number | undefined, message: string) => setBadge(tabId, "!", colors.failed, message)
export const clearBadge = (tabId: number | undefined) => setBadge(tabId, "", colors.saved, strings.menu.page)
