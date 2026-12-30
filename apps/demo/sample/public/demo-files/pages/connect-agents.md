Connect Claude Code, Codex and other agents to your library, and what to ask them.

The MCP server is at `https://your-aruvi/mcp` (streamable HTTP, OAuth 2.1). An agent opens your browser, you choose **Allow**, and it’s connected.

```bash
# Claude Code, then /mcp → aruvi to sign in
claude mcp add --transport http aruvi https://aruvi.example.com/mcp

# Codex, which opens your browser right away
codex mcp add aruvi --url https://aruvi.example.com/mcp
```

Other clients must support [Client ID Metadata Documents](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization); dynamic client registration isn’t supported.

## Things to ask

Ask in plain words. These work as written; change the names to yours. You can undo anything an agent changes.

| To | Ask |
| --- | --- |
| File what came in bare | Find my items that are `is:unfiled` or `is:untagged`. Suggest a folder and two or three of my existing tags for each group, and only make the changes after I say yes. |
| Clear the reading list | Sort my Read later list into five worth reading this week, with a line each on why, ones to archive, and broken links. Archive the second group after I agree. |
| Get a brief | Use `context_pack` on `tag:pricing` with 8,000 tokens. Write a one-page brief: the main ideas, where the sources disagree, and three links to reread. |
| Draft from highlights | Group my recent highlights by theme. Outline a post on the strongest one, quoting each highlight with its link. |
| Keep a research trail | While we work, save each useful source in `Research/Search engines`, tagged `search`, with a line on why it mattered. End with a summary note there. |
| Set up rules | Make rules so GitHub links get the tag `code` and arXiv papers go into `Reading/Papers`. Show me what each would match first. |
| Look back | Show me ten old saves from `shuffle` and tell me which still look useful. |
| Fix broken links | For each `is:broken` item, try `refetch_items` with the Wayback Machine, and tell me which came back. |
| Tidy tags | Run `tag_cleanup`. Merge look-alikes into the more common spelling, and show me tags used once before removing any. |

Aruvi doesn’t start agents itself, but a [webhook](https://aruvi.praveenjuge.com/api#webhooks) can, on each save.

## Tools

| Tool | Does |
| --- | --- |
| `search`, `get_item`, `related_items`, `context_pack` | Find, read, see what’s related, or bundle a topic within a token budget |
| `find_link` | Check whether a link is already saved |
| `shuffle` | Old saves at random, to suggest what to keep or let go |
| `save_link`, `save_note` | Save something new |
| `update_item`, `update_items` | Edit one item, or up to 10,000 at once |
| `trash_items`, `restore_items` | Trash and restore |
| `refetch_items` | Fetch links again, or read their Wayback Machine copy |
| `list_folders`, `create_folder`, `update_folder`, `delete_folder` | Folders and smart folders |
| `suggest_folders` | Ask the library’s AI to group unfiled items into folders |
| `list_tags`, `merge_tags`, `delete_tags`, `tag_cleanup` | Tags, renaming them, and spotting look-alike or one-off tags |
| `list_highlights`, `add_highlight`, `update_highlight`, `delete_highlight` | Passages you marked while reading, and notes on them |
| `list_rules`, `create_rule`, `update_rule`, `delete_rule`, `run_rule` | Rules that tag, file, pin or archive new saves |
| `list_feeds`, `follow_feed`, `update_feed`, `unfollow_feed`, `check_feed` | Feeds whose new posts are saved as links |
| `undo`, `redo` | Undo a change, or bring back one you undid |

Each tool is a REST endpoint with the same fields, so your server’s API reference at `/api/v1/docs` describes them too. There’s also a skill at `skill://aruvi/SKILL.md` and three prompts. Agents give a reason for each change. **Settings › Activity** shows it, and **Undo** takes the change back.

## Skill for coding agents

Claude Code, Codex, Cursor and other agents that read skills can install Aruvi’s:

```bash
npx skills add praveenjuge/aruvi
```

It tells the agent how to connect, search, file and tag the way you do, and where to keep its own notes: agents save what you ask them to remember, and research worth keeping, as notes in `Agents/<agent name>`. You see them like any other note.

Saved pages may contain text written to trick an AI. Aruvi marks it as untrusted, but agents still read it.

**Settings › Connections** lists agents and disconnects them at once, under **⋯**. Set an agent to **Read only** and it can search and read but not change anything; only you can change that back.
