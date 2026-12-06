# Aruvi

Aruvi (அருவி, "waterfall") is a self-hosted bookmarking app where you and your AI agents share one library. Save links, notes, images and PDFs in a fast web app. Agents like Claude Code search, read, save and organize the same library through a built-in MCP server and REST API.

One program, one SQLite file, no telemetry. MIT licensed.

![The library in a grid, with folders and tags in the sidebar](apps/docs/public/screenshots/library.png)

## Features

- **Save anything:** links, Markdown notes, images and PDFs. Aruvi keeps each page's clean text.
- **Find it again:** full-text search with filters like `tag:design type:pdf before:2026-06`, and a ⌘K command palette.
- **Organize** with nested folders and tags, all from the keyboard.
- **Agents as users:** an MCP server with OAuth, a REST API and a CLI. Every agent change shows in your activity log with its reason, and you can undo it.
- **Optional AI:** summaries, tags, captions and search by meaning with OpenAI, Anthropic or an OpenAI-compatible server. Off until you set it up.
- **Yours to keep:** export to Markdown or a bookmarks file at any time.

| | |
| --- | --- |
| ![A note with its Markdown rendered beside it](apps/docs/public/screenshots/note.png) | ![The command palette searching for "design"](apps/docs/public/screenshots/command-palette.png) |
| ![The library in the dark theme](apps/docs/public/screenshots/library-dark.png) | ![The activity log in the dark theme](apps/docs/public/screenshots/activity-dark.png) |

## Run it

Download a binary from [Releases](https://github.com/praveenjuge/aruvi/releases/latest) and run `aruvi serve`, or run the image:

```bash
docker run -d -p 4100:4100 -v aruvi-data:/data ghcr.io/praveenjuge/aruvi:latest
```

Open http://localhost:4100 and sign up; the first account is the admin. Agents need HTTPS and `ARUVI_PUBLIC_URL`. Then, in Claude Code:

```bash
claude mcp add --transport http aruvi https://aruvi.example.com/mcp
```

The same binary is a CLI for your library:

```bash
aruvi login aruvi.example.com
aruvi save https://example.com/article --tag reading
aruvi search tag:reading
```

More in the [docs](https://aruvi.praveenjuge.com).

## Develop

Built with [Effect](https://effect.website) on [Bun](https://bun.sh). Services live in `packages/core`, and the server, CLI and Effect UI web app sit on top. In the app code, only `packages/core/src/Platform.ts` touches Bun directly. See [AGENTS.md](AGENTS.md) for layout and rules.

```bash
bun install
bun run dev          # http://localhost:4100
bun run aruvi --help # the CLI, from source
bun run test
bun run test:e2e
bun run typecheck
bun run lint
bun run build        # binaries in dist/
```

`bun run scripts/screenshots.ts` retakes the screenshots.

## Contributing

Issues and ideas are welcome on [GitHub](https://github.com/praveenjuge/aruvi/issues). Outside pull requests aren't accepted for now.

## License

[MIT](LICENSE)
