# The web app

A classy, minimal SaaS tool: white, true-neutral greys, one meadow green accent, high contrast. Tokens live in `apps/web/src/styles.css`; layout in `app.css`.

- Use tokens only: no raw hex, px font sizes or one-off spacing in components. The theme previews are the one exception.
- Colour: white main area, a faint `--bg-sunken` sidebar, hairline `--border`. Dark mode is near-black neutral. No shadows.
- Green (`--accent`) is for primary buttons, the selected nav item (soft tint, green icon), focus rings, links, switches, checks and selection. Nothing else.
- Text: `--text` for content, labels and nav. `--text-muted` only for metadata and hints. Icons stay muted. Keep text pairs at WCAG AA.
- Type: the system font, 13px base. Hierarchy comes from weight: titles semibold with slight negative tracking, not bigger sizes.
- Corners: 6px controls, 10px cards and panels.
- Hover is a faint neutral (`--bg-hover`). Cards and panels are white with a hairline border, not fills.
- Buttons: primary (solid green), secondary (white, hairline), quiet (borderless), danger (red text; solid red only in a confirm dialog). At most one primary per page or dialog.
- Inputs: white, hairline border that darkens on hover, 2px green focus ring.
- Lists: rows in a bordered card, split by hairlines. A selected grid card gets a 2px green ring; a selected row a soft green tint.
- Toasts: bottom centre, inverted pill (`--inverse-bg`).
- Empty states: small icon, short title, one hint line, and one action when there's an obvious next step.
- Density: compact rows and controls, generous page margins and section gaps.
- Changes that can be undone happen at once with an Undo toast; only irreversible ones ask first.
- Motion: 100–150ms colour and opacity transitions, nothing that bounces or slides far.
- Check every UI change in the browser, in light and dark, before calling it done.
