# Aruvi

Aruvi (அருவி, "waterfall") is a self-hosted bookmarking app where you and your AI agents share one library. Save links, notes, images and PDFs in a fast web app. Agents like Claude Code search, read, save and organize the same library through a built-in MCP server and REST API.

One program, one SQLite file, no telemetry. MIT licensed.

![The library in a grid, with folders and tags in the sidebar](apps/docs/public/screenshots/library.png)

## Features

- **Save anything.** Paste a link anywhere, drop in images and PDFs, or write a Markdown note. Aruvi reads each page and keeps its clean text.
- **Find it again.** Search every word, with filters like `tag:design type:pdf folder:work before:2026-06`. ⌘K opens a command palette for everything.
- **Organize.** Nested folders and tags, with tags added by AI marked so you can keep or drop them. Keyboard shortcuts for all of it.
- **Agents as first-class users.** An MCP server at `/mcp` with OAuth sign-in, a REST API with OpenAPI docs, and a device flow for scripts. Every change an agent makes shows in your activity log with its reason, and you can undo it.
- **Optional AI.** Summaries, tags, image captions and search by meaning, with OpenAI, Anthropic or any OpenAI-compatible server such as Ollama. Off until you set it up.
- **Yours to keep.** Export as Markdown with your original files, or as a bookmarks file. Delete your account and everything goes with it.
- **Light and dark, phone and desktop,** checked against WCAG 2.2 AA.

| | |
| --- | --- |
| ![A note with its Markdown rendered beside it](apps/docs/public/screenshots/note.png) | ![The command palette searching for "design"](apps/docs/public/screenshots/command-palette.png) |
| ![The library in the dark theme](apps/docs/public/screenshots/library-dark.png) | ![The activity log in the dark theme](apps/docs/public/screenshots/activity-dark.png) |

## Run it

Download a binary from [Releases](https://github.com/praveenjuge/aruvi/releases/latest) and run `aruvi serve`, or run the image:

```bash
docker run -d -p 4100:4100 -v aruvi-data:/data ghcr.io/praveenjuge/aruvi:latest
```

Open http://localhost:4100 and create the first account; it becomes the admin. To connect agents, put Aruvi behind HTTPS and set `ARUVI_PUBLIC_URL`. Then, in Claude Code:

```bash
claude mcp add --transport http aruvi https://aruvi.example.com/mcp
```

The same binary is a CLI for your library, here or on any other machine:

```bash
aruvi login aruvi.example.com
aruvi save https://example.com/article --tag reading
aruvi search tag:reading
```

The [docs](https://aruvi.praveenjuge.com) cover installing, reverse proxies, configuration, agents, the API and AI.

## Develop

Aruvi is built with [Bun](https://bun.sh) and [Effect](https://effect.website): an Effect `HttpApi` server, an Effect UI web app, an Effect CLI, and services in `packages/core` that both REST and MCP use.

```bash
bun install
bun run dev          # http://localhost:4100, with the Effect UI devtools for agents
bun run aruvi --help # the CLI, from source
bun run test         # unit tests
bun run test:e2e     # end-to-end tests: web app, REST, MCP and CLI
bun run typecheck
bun run lint         # Oxlint with Effect's rules
bun run build        # web app and binaries in dist/
```

`bun run scripts/screenshots.ts` retakes the screenshots above from a fresh library.

## Contributing

Issues and ideas are welcome on [GitHub](https://github.com/praveenjuge/aruvi/issues). Pull requests from outside aren't accepted for now.

## License

[MIT](LICENSE)
