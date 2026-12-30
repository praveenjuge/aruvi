// Safari runs this in the page being shared, and hands the answer to the share sheet: the page as the browser has it,
// so one behind a sign-in is saved with its text.
class Page {
  run({ completionFunction }) {
    const html = document.documentElement.outerHTML
    // The server takes 5 MB, and fetches the page itself without it.
    completionFunction({ url: location.href, title: document.title, html: html.length < 4_900_000 ? html : "" })
  }
}
// Safari looks for it by this name.
// oxlint-disable-next-line no-unused-vars
var ExtensionPreprocessingJS = new Page()
