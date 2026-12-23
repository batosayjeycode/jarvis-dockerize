# PR review dashboard

A local web app that runs several Claude Code PR reviews at the same time. It has no npm dependencies and does not use Docker.

```bash
make review-dashboard     # then open http://localhost:4747
```

It needs Node.js 22, a signed-in `claude` CLI, and `BITBUCKET_EMAIL` and `BITBUCKET_API_TOKEN` exported in your shell.

## Using it

- **Links:** paste one or more Bitbucket PR links, Jira links or Jira keys. If a ticket has several PRs, or none that are open, you choose which to review.
- **Skill:** *Auto* picks the review skill mapped to the repo in `config.json`. The list is read from `.claude/` in this project and in your home folder.
- **Run at once:** 1 to 6 reviews, 3 by default. The rest wait as Pending. All of them share your Claude usage limits.
- **Posting comments:** the dashboard never posts. Use *Copy resume command* to continue that review in a terminal, where the skill asks which comments to post.

## How reviews stay separate

- Each review is its own `claude` process with read-only tools: no shell, file edits or subagents. Jira access is read-only too.
- The server fetches the PR and checks it out in a temporary worktree per review. Git commands on one clone run one at a time, and your branches, refs and working trees are not changed.
- Agents don't get the Bitbucket credentials, and reads of `.env*`, `env-*.txt`, `secret.js` and `.pem` files are denied.
- The server listens on `127.0.0.1` only. A review is stopped after 30 minutes.

## Limits

- Tests are not run, because that would execute the PR's code. `review-pr-sanctum` normally runs them for `sanctum-api`, so resume the review in a terminal for that.
- Other skills can be selected, but steps that need a shell or file edits are skipped.

## Settings

| Setting | Purpose |
| --- | --- |
| `config.json` | Maps each repo to its skill and local clone |
| `REVIEW_DASHBOARD_PORT` | Port, 4747 by default |
| `REVIEW_DASHBOARD_DATA` | Where reports are kept, `~/.cache/jarvis-review-dashboard` by default |
| `CLAUDE_BIN` | Path to the `claude` CLI |

Run the tests with `node --test review-dashboard/test.mjs`.
