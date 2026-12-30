# The web app

A classy, minimal SaaS tool: white, true-neutral greys, one meadow green accent, high contrast. Tokens live in `apps/web/src/styles.css`; layout in `app.css`.

- Use tokens for type and spacing too, not only colours.
- Colour: white main area, a faint `--bg-sunken` sidebar, hairline `--border`. Dark mode is near-black neutral.
- Green (`--accent`) is for primary buttons, the selected nav item (soft tint, green icon), focus rings, links, switches, checks, selection and the icon of an empty state.
- The other colours (`tone-*`) are small touches: a folder's icon (its colour comes from its id), the kind of an item, a note's card. Never for text, buttons or whole panels. Companies' own logos are in `components/Brands.ts`, where a row names that company.
- Text: `--text` for content, labels and nav. `--text-muted` only for metadata and hints. Other icons stay muted. Keep text pairs at WCAG AA.
- Type: the system font, 13px base. Hierarchy comes from weight: titles semibold with slight negative tracking, not bigger sizes.
- Corners: 6px controls, 10px cards and panels.
- Hover is a faint neutral (`--bg-hover`). Cards and panels are white with a hairline border, not fills.
- Shadows (`--shadow-menu`, `--shadow-dialog`) are only for what floats over the page: menus, dialogs, the palette, toasts. Cards never have one.
- Header: one search as wide as it can be, and one `ViewMenu` with the type, order, layout and page actions. Add to that menu, never a second control.
- Loading: `loading(h)`, one spinner in the middle, never skeletons or parts arriving one by one. A first visit stays under the cover in `index.html` until nothing on the page has `data-loading`.
- Buttons: primary (solid green), secondary (white, hairline), quiet (borderless), danger (red text; solid red only in a confirm dialog). At most one primary per page or dialog.
- Inputs: white, hairline border that darkens on hover, 2px green focus ring.
- Lists: rows in a bordered card, split by hairlines. A selected grid card gets a 2px green ring; a selected row a soft green tint.
- Toasts: bottom centre, inverted pill (`--inverse-bg`).
- Empty states: small icon, short title, one hint line, and one action when there's an obvious next step.
- Density: compact rows and controls, generous page margins and section gaps.
- Changes that can be undone happen at once with an Undo toast; only irreversible ones ask first.
- Motion: 100–150ms colour and opacity transitions, nothing that bounces or slides far.
- Check every UI change in the browser, in light and dark, before calling it done.
