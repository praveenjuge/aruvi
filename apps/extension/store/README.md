# Store listings

What to type into the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole) and the [Firefox Developer Hub](https://addons.mozilla.org/developers/). `pnpm --dir apps/extension pictures` retakes the pictures here.

`pnpm --dir apps/extension build --zip` makes the files to upload, and every [release](https://github.com/praveenjuge/aruvi/releases) has them attached.

## Both stores

**Name:** Aruvi

**Summary:** Save pages, links, images and text to your own Aruvi, the self-hosted bookmarking app.

**Description:**

> Save the page you're on to your own Aruvi with one click, then file, tag and note it before you move on.
>
> You need an Aruvi of your own, or an account on someone else's. Aruvi is a free, open source bookmarking app that runs in your own Cloudflare account. See https://aruvi.praveenjuge.com.
>
> • Click the button to save the page. Pick a folder, add tags, write a note, or undo.
> • Right-click a page, a link, an image or selected text to save it.
> • Pages behind a sign-in come through as you see them.
> • Import this browser's bookmarks, folders and all, in one change you can undo.
>
> What it sends: when you save, the page's address, title and content go to the Aruvi you connected, and nowhere else. There are no analytics and no ads. It has no access to pages you don't save.
>
> The code is at https://github.com/praveenjuge/aruvi.

**Website:** https://aruvi.praveenjuge.com

**Support:** https://github.com/praveenjuge/aruvi/issues

**Privacy policy:** https://aruvi.praveenjuge.com/privacy#browser-extension

**Pictures:** `1-save.png`, `2-connect.png`, `3-import.png`

## Chrome Web Store

Upload `aruvi-extension-chromium`. The icon is `../icons/icon-128.png` and the small promo tile is `promo-440x280.png`.

**Category:** Tools. **Language:** English. **Visibility:** Public, in all regions. Free.

**Single purpose:** Save web pages, links, images, selected text and bookmarks to the person's own Aruvi, a self-hosted bookmarking app.

**Why each permission:**

- `activeTab`: Reads the address, title and HTML of the tab the person clicks the extension on, to save that page. It reads no other tab.
- `contextMenus`: Adds the right-click items that save a page, link, image or selected text.
- `scripting`: Copies the HTML of the page being saved, so a page behind a sign-in is saved as the person sees it. It runs one packaged function, only on the tab `activeTab` granted.
- `storage`: Keeps the address of the person's Aruvi and their sign-in on this device.
- `bookmarks` (optional): Reads the browser's bookmarks when the person chooses Import bookmarks. The browser asks first.

**Remote code:** No, it uses none.

**Data it uses:** personally identifiable information (the account's email, shown in the popup), authentication information (the sign-in to the person's Aruvi), web history (addresses of pages the person saves), and website content (pages, images and text the person saves). All three statements on limited use are true: data isn't sold, isn't used for anything but saving, and isn't used for credit or lending.

## Firefox Add-ons

Upload `aruvi-extension-firefox`, listed on this site, for Firefox on desktop only. When it asks for source code, say yes and upload `aruvi-extension-source`.

**Category:** Bookmarks. **License:** MIT. Not experimental, and needs no payment.

**Notes to reviewer:**

> The code is plain TypeScript with no dependencies. The build only takes the types out. With Node 24, run `node apps/extension/build.ts` in the source, with nothing to install, and compare `apps/extension/dist/firefox`.
>
> To test: open any web page, click the button, type the address of the test Aruvi, choose Connect, sign in on the tab that opens with the test account, and choose Connect there. The tab closes and the page is saved.
>
> The extension only sends data to the Aruvi the person connects, when they save something. `authenticationInfo` is that sign-in, `browsingActivity` the address of a saved page, `websiteContent` the saved page, and the optional `bookmarksInfo` is asked for on Import bookmarks.

Both stores need a test account. Type its address, email and password only into the store's form, never here.
