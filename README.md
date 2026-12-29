# Aruvi

Aruvi (அருவி, "waterfall") is a self-hosted bookmarking app where you and your AI agents share one library. One program, one SQLite file, no telemetry. MIT licensed.

![The library in a grid, with folders and tags in the sidebar](apps/docs/public/screenshots/library.png)

- Save links, Markdown notes, images and PDFs, and search their full text.
- Agents use the same library through MCP, a REST API or the CLI. Every change is logged and can be undone.
- Optional AI summaries, tags and search by meaning, with the provider you choose.

| | |
| --- | --- |
| ![A note with its Markdown rendered beside it](apps/docs/public/screenshots/note.png) | ![The command palette searching for "design"](apps/docs/public/screenshots/command-palette.png) |
| ![The library in the dark theme](apps/docs/public/screenshots/library-dark.png) | ![The activity log in the dark theme](apps/docs/public/screenshots/activity-dark.png) |

## Run it

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/praveenjuge/aruvi)

This puts Aruvi on your own Cloudflare account. It's new, so try it with things you can afford to lose until version 0.2.0 is out. Pick a setup password on that page, leave the location hint empty, and use the setup password to create your account.

Or run it on your own machine.

Download a binary from [Releases](https://github.com/praveenjuge/aruvi/releases/latest) and run `aruvi serve`, or:

```bash
docker run -d -p 4100:4100 -v aruvi-data:/data ghcr.io/praveenjuge/aruvi:latest
```

The image is also on Docker Hub as [`praveenjuge/aruvi`](https://hub.docker.com/r/praveenjuge/aruvi).

Open http://localhost:4100 and sign up; the first account is the admin. See the [docs](https://aruvi.praveenjuge.com) for HTTPS, agents and the CLI.

## Develop

Built with [Effect](https://effect.website) on [Bun](https://bun.sh). See [AGENTS.md](AGENTS.md) for layout and rules.

```bash
bun install
bun run dev    # http://localhost:4100
bun run seed   # a dev account and sample library; login in .dev-account
bun run test
bun run lint
bun run build:binaries  # in dist/
```

Issues are welcome on [GitHub](https://github.com/praveenjuge/aruvi/issues); outside pull requests aren't accepted for now.
