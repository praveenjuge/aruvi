import { linksToTry, pages } from "../sample/pages.ts"
import { strings } from "./strings.ts"

const element = <K extends keyof HTMLElementTagNameMap>(name: K, className: string, ...children: ReadonlyArray<Node | string>) => {
  const made = document.createElement(name)
  made.className = className
  made.replaceChildren(...children)
  return made
}

/** The demo's own strip under the app: what this is, or links to try on the page that saves them, and the way to a real Aruvi. */
export const showBar = (base: string) => {
  const install = Object.assign(element("a", "demo-install", strings.install), { href: "/install" })
  const about = element("p", "demo-text", element("span", "demo-hello", strings.hello), element("span", "", strings.lasts))

  const links = element("p", "demo-text demo-links", element("span", "", strings.tryLink), ...linksToTry.map((name) => {
    const button = Object.assign(element("button", "demo-link", pages[name].title), { type: "button" })
    button.addEventListener("click", () => {
      const field = document.querySelector<HTMLTextAreaElement>("main textarea")
      if (field === null) return
      field.value = pages[name].url
      field.dispatchEvent(new Event("input", { bubbles: true }))
      field.focus()
    })
    return button
  }))

  const bar = element("aside", "demo-bar", element("div", "demo-sign", about, links, install))
  bar.setAttribute("aria-label", strings.title)
  document.body.appendChild(bar)

  // The app changes the title with each page, and that's the one sign of it outside the app.
  const follow = () => {
    links.hidden = location.pathname !== `${base}/add`
    about.hidden = !links.hidden
  }
  new MutationObserver(follow).observe(document.head, { childList: true, subtree: true, characterData: true })
  addEventListener("popstate", follow)
  follow()
}
