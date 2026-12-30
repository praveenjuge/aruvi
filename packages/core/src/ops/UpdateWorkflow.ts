/** Where a copy's code is, as its build on Cloudflare saw it. */
export interface CopySource {
  /** On GitHub, as `owner/name`. */
  readonly repository: string
  readonly branch: string
  /** Whether the workflow below was there. */
  readonly updates: boolean
}

export const WORKFLOW_PATH = ".github/workflows/update.yml"

/**
 * What keeps a copy made with the deploy button up to date. Cloudflare leaves
 * our workflows out of a copy, so the admin adds this one from a link that
 * fills it in. GitHub lets no workflow change workflows, so a copy never gets a
 * newer version of this one and it does little: it commits whatever
 * `tooling/scripts/update.ts` changed, which keeps that script up to date too.
 */
export const UPDATE_WORKFLOW = `# Keeps this copy of Aruvi up to date. Each day it looks for a new release and
# commits its version and update scripts, and Cloudflare then builds and deploys that. A release is
# taken three days after it's out, or at once when it fixes a security problem.
# To stop updates, delete this file.
name: Update Aruvi
on:
  schedule:
    - cron: "23 5 * * *"
  # Runs once when this file is added.
  push:
    paths: [${WORKFLOW_PATH}]
  # "Run workflow" takes the newest release without the wait.
  workflow_dispatch:
permissions:
  actions: write
  contents: write
concurrency: update
jobs:
  update:
    if: github.repository != 'praveenjuge/aruvi'
    runs-on: ubuntu-latest
    timeout-minutes: 5
    env:
      GH_TOKEN: \${{ github.token }}
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v6
        with:
          node-version: 24
      # GitHub stops daily runs after 60 quiet days, unless they're switched on again.
      - run: gh api -X PUT "repos/$GITHUB_REPOSITORY/actions/workflows/update.yml/enable"
      - run: node tooling/scripts/update.ts \${{ github.event_name == 'workflow_dispatch' && '--now' || '' }}
      - run: |
          git add --all
          git diff --cached --quiet && exit 0
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git commit -m "Update Aruvi to $(node -p 'require("./aruvi-release.json").version')"
          git push
`

/** The page for the copy's updates: where to run one now, or where to add the workflow, filled in. */
export const updatesPage = ({ repository, branch, updates }: CopySource) =>
  updates
    ? `https://github.com/${repository}/actions/workflows/update.yml`
    : `https://github.com/${repository}/new/${encodeURIComponent(branch)}?filename=${encodeURIComponent(WORKFLOW_PATH)}&value=${encodeURIComponent(UPDATE_WORKFLOW)}`

/** Reads what the deploy wrote down. Anything else means nobody knows where the code is. */
export const parseCopySource = (text: string | undefined): CopySource | null => {
  const [, repository, branch, updates] = /^([\w.-]+\/[\w.-]+) (\S+) (on|off)$/.exec(text ?? "") ?? []
  return repository === undefined || branch === undefined ? null : { repository, branch, updates: updates === "on" }
}
