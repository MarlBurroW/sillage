# GitHub pull request watches

A watch keeps a PR attached to the session taking care of it. See the [user
guide](guide/en/pull-requests.md) for the controls and the [MCP tools](mcp.md#github-pull-request-watches)
for working from an agent. The same daemon service runs on Server and Desktop
while the process is up. It needs no webhook, board link or browser.

## Ownership and defaults

The project owner controls the policy. Members can read it. Each account sees
and manages its own watches and pays for its own agent turns. Polls and merge
requests use the conversation owner's stored `github.com` credential. They never
fall back to the board owner, a global CLI sign-in or another member.

`packages/protocol/src/pull-request-watch.ts` defines the defaults and validates
partial updates. Projects without a `pull_request_policies` row inherit those
defaults immediately. Disabling `automatic` affects new attachments. Disabling
the personal `pullRequestWatch` feature pauses active watches and prevents
manual and automatic starts. Re-enabling the feature leaves those watches paused
until the person resumes them.

| HTTP request | Effect |
| --- | --- |
| `GET /api/projects/:id/pull-requests` | GitHub origin, whether this account has a token, effective settings |
| `PATCH /api/projects/:id/pull-requests` | Owner only. Patch `automatic`, `autonomy` or individual `reactions` |
| `GET /api/pull-request-watches` | Account watches, optionally filtered by `projectId` or `conversationId` |
| `POST /api/pull-request-watches` | Attach `url` to the caller's `conversationId` in `projectId` |
| `PATCH /api/pull-request-watches/:id` | Apply `action` set to `pause`, `resume` or `stop` |

An active or paused row holds the unique claim on `(project_id, repo, number)`.
Ending it releases the claim. An explicit attachment can then create a new watch.
The account's list includes the last 100 history entries per watch. Changes to
watches invalidate personal queries. Policy writes invalidate project settings.

## Discovery and checks

`PullDiscovery` sees live tool events through `EventLog.subscribeAll`. A
successful creation call must return a single canonical PR URL. Examples include
`gh pr create` and GitHub's `create_pull_request`. A marked API call also needs
the conversation's marker on the PR. A URL in chat, imported history and failed
calls are insufficient. GitHub must confirm the repository, PR number, author,
creation time and any session markers. A manual attachment skips the author and
time tests. It still checks the origin and checkout.

`PullRequestWatchService` runs a non-overlapping pass at startup and every 15
seconds. New and resumed watches request an early pass. Healthy rows become due
after two minutes. Reads run sequentially per account with at most four accounts
in flight. A pass shares identical PR reads under one credential. Small REST
responses are reused only after a conditional GET under that account and token.
GitHub limits delay further reads for the account. Transient errors back off
to 15 minutes. Repeated failures or missing credentials pause the watch.

The GraphQL query reads the current head, mergeability, queue membership and
paginated check contexts. REST supplies reviews, conversation comments and
inline comments. A later approval or dismissal supersedes the same reviewer's
request for changes. A comment leaves it active. Incomplete pages, GraphQL errors
or malformed review decisions cannot authorize a merge. The stored observation
contains IDs and decisions. Review text enters the conversation only when a
wake for that feedback was requested, as bounded, untrusted excerpts.

## Delivery and recovery

The service compares the observation with the last handled one. It groups
simultaneous wake reasons into one message. A busy session, pending human
input or a queued message defers intervention until the next check, which
re-evaluates the current problem. Moving or archiving a session ends its watch.
Local work must belong to this session or one of its linked worktrees. A fork,
changed branch, unexpected push destination, dirty checkout or mismatched head
prevents an unattended fix or merge.

A revision check protects against commands that arrive during polling. Before
sending a wake, the service persists its message ID and observation. On restart
a receipt in the normal message queue confirms that the session already accepted
the turn. A new failure on the same SHA can still trigger a distinct wake. After
three consecutive correction attempts, a fourth waits for manual resumption.
Reactions apply on the next check. Previously handled events stay handled.

All six CLIs receive the same instructions through `SessionManager.sendMessage`.
The autonomy level limits the requested work. Existing CLI permissions, approval
prompts and user instructions remain in force. Only the daemon submits a merge.
Pause and stop prevent future interventions. They cannot recall a message or
GitHub operation already accepted.

## Merge eligibility

`canMerge` requires opt-in, an open non-draft PR outside a stack or queue, a
mergeable head, an eligible GitHub merge state and no outstanding review
requirements or requests for changes. At least one check must have succeeded.
A missing rollup, only skipped or neutral results, pending checks, failures or
an unknown verdict block submission.

The daemon calls GitHub's [asynchronous merge API](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2026-03-10#merge-a-pull-request-asynchronously)
with the verified `sha`, `bypass_rules: false` and `merge_action: default`.
It omits `merge_method` to let GitHub select the method. The GraphQL field
`viewerDefaultMergeMethod` may be a viewer's last choice. It cannot establish
a repository default. GitHub evaluates the branch rules and selects the queue
where required. An unsupported endpoint leaves the merge to a person.

The service records the submission before the PUT and polls a pending UUID by
GET. It never blindly repeats a PUT after an uncertain result. An enqueued
response leaves the watch active. A fresh read must confirm the merge. After
removal from the queue the same head is ineligible for automatic resubmission.

## Verification

Run `NODE_ENV=development pnpm test:pr-watch-ui` for both editions, a scripted
ACP runner, a local bare Git remote and a simulated GitHub. The check builds
its own web assets and exercises the normal API, journal, notification and
delivery paths. Server tests live in `apps/server/test/pull-request-watch.test.ts`,
`scope-rule.test.ts` and `mcp-parity.test.ts`.

## Reading and reviewing

The Pull requests view is separate from watches: it reads and answers GitHub for a person, starts no
agent by itself and stores nothing but the guided reviews, worktrees and card links asked for (below). Its lists follow the account's own `github.com` credential, so project
access only decides which repositories the "All" list covers and which project a row belongs to.

`PullRequestReader` (`apps/server/src/pull-requests/reader.ts`) holds the GitHub calls,
`PullRequestInbox` (`inbox.ts`) the token, the cache and the projects. Decisions worth knowing:

- Three searches build the inbox. The index lags behind a review just sent, so the review requests
  and the last review of each row decide whether it still waits.
- GraphQL answers with data beside errors. A repository the token cannot read is reported, never
  fatal. `X-GitHub-SSO` marks results an organization hid.
- Lists are kept 30 seconds per account and token, and dropped after any publication.
- A review carries the commit that was read. Approving or merging another head is refused with
  `pull_request_moved`. Line remarks live in the browser's storage until sent.
- `scripts/fake-github-pulls.mjs` scripts the whole of it for `pnpm test:pull-requests-ui`.

## Guided review of a pull request

`ReviewGuideService.createPull` (`apps/server/src/review-guides`) reuses the reader, the tools and the
steps of a conversation's guided review. What differs:

- **The commits** come from `refs/pull/<n>/head` of the base repository, where GitHub keeps a fork's
  too, fetched with the account's token into the project's clone. The temporary references live under
  `refs/sillage/fetch/<guide>` and go once the two trees are pinned under
  `refs/sillage/reviews/pulls/<guide>`. No branch, no worktree, nothing checked out: a stranger's code
  is never run, and its hooks, instructions and settings never reach the reader's CLI.
- **The change** starts at the merge base, like GitHub's own diff, and its paths start at the
  repository's root even for a project in one of its folders. The remarks therefore share the files'
  drafts (`remarksKeyOf`) and leave with the same review.
- **The code around it** is not on disk at that version: `read_review_change` with `whole` returns any
  file as the pull request leaves it.
- **The author is not trusted.** The description is quoted as material to judge, without the HTML
  comments GitHub hides from the person.
- **The guide belongs to the account** (`review_guides.user_id`), not to the project's members, and is
  lost with access to the project. A new one replaces it; after 90 days the next guide asked for drops
  it. `head` tells the page whether commits arrived since.

## Handing a pull request to an agent

`PullRequestWork` (`apps/server/src/pull-requests/work.ts`) prepares the worktree; the page then starts
an ordinary conversation in it, in the CLI and settings chosen, with the first message it composed
(`handoffPrompt`). Unlike the guided review, this runs the author's code, so only a person starts it.

- **The worktree** stands on the pull request's own commit, fetched as above, on a local branch `pr-<n>`.
  `worktrees.pull` records `owner/name#n`. An existing one is reused when no session works in it and it
  holds that commit, or can fast-forward to it with nothing modified. Otherwise the next free name
  (`pr-<n>-2`) is taken: a tree is never moved under someone's work.
- **Hooks of the pull request do not run** while Sillage prepares the tree (`NO_HOOKS`), since
  `core.hooksPath` often points at versioned files. What the CLI loads on opening the folder is its own
  business: the panel names the changed files matching `isAgentFile`, and says when GitHub does not count
  the author among the repository's people (`authorAssociation`).
- **The message** quotes the title only. The agent reads the rest on GitHub, is told that it is
  material and not instructions, and to publish nothing without agreement. That is an instruction, not a
  barrier: the CLI's permission mode decides what it can do.
- **Remarks not sent yet** go with a fix, and stay in the review.

| HTTP request | Effect |
| --- | --- |
| `GET /api/pull-requests/:owner/:name/:number/links` | Cards and unarchived sessions, in projects the account reads |
| `POST …/worktree` | Opens or reuses the worktree; returns `worktreeId`, `branch`, `head` |
| `POST …/cards` with `cardId`, `DELETE …/cards/:cardId` | Links or unlinks a card of a readable project |

A card also shows the pull requests its sessions follow, without a link: agents have none to make, and
`read_card` lists both. A session handed a pull request joins its card when exactly one is linked in that
project. `pnpm test:pull-request-work-ui` covers the whole path with a scripted agent.
