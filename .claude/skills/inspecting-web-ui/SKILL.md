---
name: inspecting-web-ui
description: Reads and drives the running Aruvi web app through the Effect UI devtools MCP server, showing each component's Model, props, message log and why things happened. Use when debugging or checking web UI behavior in apps/web while `bun run dev` is running.
mcpServers:
  effect-ui:
    url: http://127.0.0.1:4774/mcp
    includeTools: ["list_sessions", "list_instances", "list_entries", "count_entries", "get_entry", "get_chain", "get_state", "diff_state", "find_instances", "get_picked", "get_message_schema", "dispatch", "wait"]
---

# Inspecting the web UI

`bun run dev` builds the web app with the Effect UI devtools and starts their MCP server on http://127.0.0.1:4774. The tools only see pages that are open, so open the app first, for example `agent-browser open http://localhost:4100`. Each page load is a new session; tools default to the newest one.

- Find a component: `list_instances`, or `find_instances` with a CSS selector for what you see on the page.
- See what it holds: `get_state` for its Model, props and query results; `diff_state` for what one entry changed.
- See why something happened: `list_entries` filtered by instance or `_tag`, then `get_chain` on an entry to follow the message to the Commands it ran and how each ended.
- Drive it: `get_message_schema` for the messages an instance accepts, `dispatch` to send them, then `wait` for the Commands they start.

The server keeps the log after a reload, so read tools still answer for a closed tab. `find_instances` and `dispatch` need the page open.
