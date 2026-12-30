# Aruvi

**One library for everything you save, shared with your AI agents.** Aruvi (அருவி, "waterfall") is a bookmarking app that runs in your own Cloudflare account. No telemetry. MIT licensed.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/praveenjuge/aruvi) &nbsp; [**Try the demo**](https://aruvi.praveenjuge.com/demo) &nbsp; [Docs](https://aruvi.praveenjuge.com)

[![Pasting a link to save it, searching inside a page, an agent saving a note, and undoing that](apps/docs/public/screenshots/demo.webp)](https://aruvi.praveenjuge.com/demo)

- **Save** links, Markdown notes, images and PDFs, and search their full text.
- **Share it with your agents** through MCP, a REST API or the CLI. Every change is logged and can be undone.
- **Let AI file it.** Summaries, tags and search by meaning come from Cloudflare's AI in your own account. No keys, and you can switch it off.

## Run it

You need a GitHub account, and a Cloudflare account with a domain that's [set up to send email](https://aruvi.praveenjuge.com/email). For just yourself, Cloudflare's free plan is enough; to let others in, you need Workers Paid, $5 a month.

1. Press **Deploy to Cloudflare** above, and choose your GitHub account. Cloudflare puts a copy of the code there.
2. Leave the rest as it is, and press **Deploy**. In a minute or two, press **Visit** to open your Aruvi.
3. Follow the four steps there: let a domain send email, add two addresses on Cloudflare, create your account, and turn on automatic updates.

[Install](https://aruvi.praveenjuge.com/install) has each step in detail, and what fits in the free plan. After that: [your own domain](https://aruvi.praveenjuge.com/email#give-aruvi-its-own-address), [backups](https://aruvi.praveenjuge.com/install#backups), [agents](https://aruvi.praveenjuge.com/agents), the [browser extension](https://aruvi.praveenjuge.com/extension) and the [`aruvi` command](https://aruvi.praveenjuge.com/cli).

## More pictures

| | |
| --- | --- |
| ![The library in a grid, with folders and tags in the sidebar](apps/docs/public/screenshots/library.webp) | ![A chapter saved to read, with a highlight, a summary and related saves beside it](apps/docs/public/screenshots/page.webp) |
| ![The library in the dark theme](apps/docs/public/screenshots/library-dark.webp) | ![What an agent changed and why, each with an undo, in the dark theme](apps/docs/public/screenshots/activity-dark.webp) |

## Develop

Built with [Effect](https://effect.website) for [Cloudflare](https://workers.cloudflare.com). See [AGENTS.md](AGENTS.md) for layout and rules.

```bash
pnpm install
pnpm dev    # http://localhost:4100
pnpm seed   # a dev account and sample library; login in .dev-account
pnpm test
pnpm lint
```

Issues are welcome on [GitHub](https://github.com/praveenjuge/aruvi/issues); outside pull requests aren't accepted for now.
