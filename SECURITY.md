# Security

## Reporting a problem

Please report security problems privately through [GitHub security advisories](https://github.com/praveenjuge/aruvi/security/advisories/new), not in a public issue. Include what you found, how to reproduce it, and which version you ran (`aruvi --version`).

Once a fix is released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Only the latest release gets security fixes. Aruvi updates its database on start, so moving to the latest release is always the fix.

## In scope

- Anything that lets one account read or change another account's library, or lets an agent or API token do more than its access allows.
- Ways around sign-in, rate limits, or the rule that page fetching never reaches private networks.
- Saved pages, uploads or snapshots that can run scripts in Aruvi's origin.
- Shared links that show more than an item's title, link, note and highlights.

## Out of scope

- An admin doing what the admin can do, such as turning on private-network fetching.
- Problems that need someone else's unlocked device, or a server already compromised.
- Missing security headers with no way to exploit them, and reports from automated scanners alone.
