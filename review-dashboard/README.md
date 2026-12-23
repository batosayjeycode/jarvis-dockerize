# PR review dashboard

A local web app that runs several Claude Code PR reviews at the same time. It has no npm dependencies and does not use Docker.

It needs Node.js 22, a signed-in `claude` CLI, and `BITBUCKET_EMAIL` and `BITBUCKET_API_TOKEN` exported in your shell.

## Run and stop

**Run it** from the project root, then open http://localhost:4747. Keep the terminal open, because the dashboard runs inside it.

```bash
make review-dashboard
```

**Stop it** with `Ctrl+C` in that terminal. It stops running reviews and removes their temporary worktrees before exiting, so give it a few seconds. Closing only the browser tab does not stop it.

If you no longer have the terminal, this does the same cleanup:

```bash
kill $(lsof -tnP -iTCP:4747 -sTCP:LISTEN)
```

Avoid `kill -9`. It skips the cleanup and can leave reviews running in the background.

**After a restart**, finished reports are still there. Reviews that were running or pending show as Failed, and *Retry* runs them again.

**If port 4747 is in use**, choose another one. Each port keeps its own review history.

```bash
REVIEW_DASHBOARD_PORT=4800 make review-dashboard
```

## Set your clone paths

Reviews need a local clone of each repo to read the full code. Without one, a review only sees the diff and can miss problems in calling code.

| Repo | Default path |
| --- | --- |
| `jarvis-api`, `jarvis-web` | `backend/` and `frontend/` in this project |
| `sanctum-api`, `sanctum-web`, `workers` | `backend/`, `frontend/` and `workers/` in `../sanctum-development`, next to this project |

If yours are somewhere else, create `review-dashboard/config.local.json` with only the paths that differ, then restart the dashboard. Git ignores this file.

```json
{
  "clones": {
    "sanctum-api": "~/projects/sanctum/backend",
    "sanctum-web": "~/projects/sanctum/frontend",
    "workers": "~/projects/sanctum/workers"
  }
}
```

Paths can be absolute, start with `~/`, or be relative to the project root. The dashboard lists any missing clones in the terminal when it starts.

## Using it

- **Links:** paste one or more Bitbucket PR links, Jira links or Jira keys. See [Reviewing several PRs](#reviewing-several-prs).
- **Skill:** leave it on *Auto* to review PRs. See [Choosing a skill](#choosing-a-skill).
- **Run at once:** 1 to 6 reviews, 3 by default. The rest wait as Pending. All of them share your Claude usage limits.
- **Posting comments:** the dashboard never posts. Use *Copy resume command* to continue that review in a terminal, where the skill asks which comments to post.

## Reviewing several PRs

The PRs can be from the same repo, different repos, or a mix. Paste all the links into the *PR or Jira links* box, one per line:

```
https://bitbucket.org/Sociolla/jarvis-api/pull-requests/5348
https://bitbucket.org/Sociolla/jarvis-api/pull-requests/5272
https://bitbucket.org/Sociolla/sanctum-web/pull-requests/247
DE-12386
```

Spaces or commas between links work too. Click *Start review* or press `Cmd+Enter` (`Ctrl+Enter` also works). `Enter` alone adds a new line.

- **Each PR becomes its own review**, with its own status and report. You can add more links while other reviews are running.
- **Jira tickets:** if a ticket has several PRs, or none that are open, tick the ones you want and click *Review selected*.
- **Bad links don't block the others.** The valid ones start, and any that fail stay in the box with the reason shown.
- **Duplicates are caught.** A PR that is already queued or running is not started twice.

## Checking which commit was reviewed

Each review shows its commit, when that commit was made and when the review started. Opening a finished review also checks Bitbucket: you see either *latest commit* or *New commits since this review*.

*Review again* fetches the PR again and adds a new review to the list. The old report stays as it was.

For an open PR, a review uses the newest commit on the branch, even if Bitbucket has not added it to the PR yet. Commits the developer has not pushed can't be seen. Only the PR's own repo is fetched, so lookups in other repos use your local clones as they are.

## Sharing a review with the developer

Open a finished review and go to the *Share* tab. It shows only the draft comments. Untick any you don't want, such as nits, then click *Copy comments* and paste the text into Slack, Bitbucket or Jira.

The copied text has the PR title and link, and each comment with its file and line. Severity and the internal "Why" analysis are left out. To copy the whole report instead, use *Copy report*.

## Suggested knowledge

If a review finds a lesson that could help with other PRs, a *Knowledge* tab appears with a suggested entry. Most reviews won't have one. Nothing is added automatically:

1. Check that the entry is true. It is written by Claude, and a wrong one would mislead everyone's reviews.
2. Click *Copy entry* and paste it into the `knowledge.md` file named in the tab.
3. Open a PR in this repo. Everyone gets the entry after it is merged, the next time they start the dashboard.

Suggestions are not included in the *Share* tab.

## Choosing a skill

Keep the default, *Auto (match the repo)*, for PR and Jira links. It picks the skill from the repo of each PR, so you can paste Jarvis and Sanctum links together. For a Jira link, it finds the ticket's PRs first and then matches each one.

| Repo | Skill used |
| --- | --- |
| `jarvis-api`, `jarvis-web` | `review-pr` |
| `sanctum-api`, `sanctum-web`, `workers` | `review-pr-sanctum` |

Choose a skill manually only when:

- **The repo isn't in the table.** *Auto* shows an error for it. Pick a skill for that one review, or add the repo to `config.json` so *Auto* handles it from then on.
- **You want a different kind of skill**, such as `create-prd`. It runs read-only, so you get the result as text in the report. It takes your input as is, without looking up PRs.

If you pick the wrong review skill for a repo, the review doesn't start and the dashboard tells you which skill to use.

The list is read from `.claude/` in this project and in your home folder. `review-pr` and `review-pr-sanctum` always come from this project, even if you have personal copies. For any other name that is in both, your personal one is used, as in Claude Code.

## Keeping reviews consistent across developers

Every PR review uses the same rules, whoever runs it. They live in this repo:

| What | Where |
| --- | --- |
| Review steps, checklists and comment tone | `.claude/skills/review-pr/` and `.claude/skills/review-pr-sanctum/` |
| Known data and code pitfalls | `references/knowledge.md` in each of those folders |
| Model and effort | `config.json` |

**Your personal setup is left out.** PR reviews don't load your `~/.claude` settings, `CLAUDE.md`, skills, plugins, hooks or memory. If you sign in to Claude through `env` or `apiKeyHelper` in `~/.claude/settings.json`, export those variables in your shell instead.

**Updates are automatic.** `make review-dashboard` first updates this project from the remote branch you track, then starts the dashboard and lists the new commits. This covers the whole project, not only the rules, but not `backend/` or `frontend/`, which are separate repos.

It only updates when that can't affect your work. If you have uncommitted changes, or local commits as well as newer remote ones, it tells you and starts without updating. The same happens if you are offline. To turn updates off, set `REVIEW_DASHBOARD_NO_UPDATE=1`.

While it runs, the dashboard warns you if:

- **Your rules are out of date.** Restart it to update.
- **It was updated while running**, for example by `git pull`. Restart it, because some rules only load at startup.
- **Your rules have changes you haven't pushed.**

You can still start a review, and its report records the warning.

**Compare two reviews** by their *Review rules* code, such as `3fa91c02`. The same code means the same skill files, instructions, model and effort. Wording and minor findings can still vary between runs.

**To change the rules**, open a PR in this repo. If a review misses something or raises a false alarm, add it to the checklist or `knowledge.md` so everyone gets the fix.

These guarantees cover reviews run from the dashboard. If you run `/review-pr` in a terminal, a personal copy in `~/.claude/skills` still wins, so delete it if you have one.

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
| `config.json`: `repos` | Maps each repo to its skill and default clone path |
| `config.local.json`: `clones` | Your own clone paths. See [Set your clone paths](#set-your-clone-paths) |
| `config.json`: `model`, `effort` | Used for every review, so results are comparable between developers. Each review shows the model it ran on. Remove them to use your own Claude Code defaults. Effort is `low`, `medium`, `high`, `xhigh` or `max` |
| `REVIEW_DASHBOARD_PORT` | Port, 4747 by default |
| `REVIEW_DASHBOARD_NO_UPDATE` | Set to `1` to start without updating this project |
| `REVIEW_DASHBOARD_DATA` | Where reports are kept, `~/.cache/jarvis-review-dashboard` by default |
| `CLAUDE_BIN` | Path to the `claude` CLI |

Run the tests with `node --test review-dashboard/test.mjs`.
