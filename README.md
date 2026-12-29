# Aruvi

Aruvi (அருவி, "waterfall") is a self-hosted bookmarking app where you and your AI agents share one library. It runs in your own Cloudflare account, and the free plan is enough. No telemetry. MIT licensed.

![The library in a grid, with folders and tags in the sidebar](apps/docs/public/screenshots/library.webp)

- Save links, Markdown notes, images and PDFs, and search their full text.
- Agents use the same library through MCP, a REST API or the CLI. Every change is logged and can be undone.
- AI summaries, tags and search by meaning, from Cloudflare's AI in your own account. No keys, and you can switch it off.

| | |
| --- | --- |
| ![A note with its Markdown rendered beside it](apps/docs/public/screenshots/note.webp) | ![The command palette searching for "design"](apps/docs/public/screenshots/command-palette.webp) |
| ![The library in the dark theme](apps/docs/public/screenshots/library-dark.webp) | ![The activity log in the dark theme](apps/docs/public/screenshots/activity-dark.webp) |

## Run it

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/praveenjuge/aruvi)

This makes a copy of the code in your GitHub account and puts Aruvi on your Cloudflare account. Choose a setup password on that page, leave the rest as it is, and use the password to create your account when it's ready.

Then open **Settings › Admin** to turn on automatic updates and invite others. The [docs](https://aruvi.praveenjuge.com) cover [your own domain](https://aruvi.praveenjuge.com/domain), [backups](https://aruvi.praveenjuge.com/install#backups), [agents](https://aruvi.praveenjuge.com/agents) and the [`aruvi` command](https://aruvi.praveenjuge.com/cli).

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
