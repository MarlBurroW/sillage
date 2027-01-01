import type {
  MachineAccess,
  AcpAgentKey,
  AgentKind,
  BrowserSiteStatus,
  BoardCommentDelivery,
  BoardIdentity,
  BoardNewCards,
  BoardWorkspace,
  CardColumn,
  StoredCardRelationKind,
  CardNotePublication,
  CardNoteMove,
  CheckpointFile,
  DecisionSourceKind,
  DecisionStatus,
  InstructionsMode, MemoryMode,
  NotificationKind,
  NotificationSourceType,
  PullRequestSettings,
  PullRequestHistoryItem,
  PullRequestWatchState,
  PullRequestWatchIssue,
  ReviewGuideState,
  ReviewStep,
  ReviewTarget,
  SessionTransport,
  UsageLimitResumeReason,
  UsageLimitResumeStatus,
  RestartResumeReason,
  RestartResumeStatus,
} from '@sillage/protocol'
import { sql, type AnyColumn, type SQL } from 'drizzle-orm'
import {
  blob,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  real,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/**
 * The schema covers the full spec, including tables needed by later batches, so only one
 * initial migration is required.
 *
 * `$type<>`, or the `enum` option, only narrows text columns that hold an enum (status, kind,
 * agent). JSON columns, `card_notes.move` aside, are plain `text` typed `string`: most name their
 * shape in a comment, and the access layer serializes and parses them. Nothing here checks that
 * shape, so stored agent configurations are read with `parseAgentConfig`, whose defaults cover
 * rows saved before a setting existed (the server's lint rejects `JSON.parse(row.config)`).
 */

const timestamp = (name: string) => integer(name, { mode: 'number' })

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false),
  createdAt: timestamp('created_at').notNull(),
})

export const authSessions = sqliteTable(
  'auth_sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    userAgent: text('user_agent'),
  },
  (t) => [index('idx_auth_sessions_user').on(t.userId)],
)

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    workspacePath: text('workspace_path').notNull(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id),
    visibility: text('visibility').$type<'private' | 'shared'>().notNull(),
    color: text('color'),
    /**
     * JSON `ProjectAgentDefaults`: one composer preset per CLI, providing project defaults
     * beneath account defaults. The CLI itself is chosen per conversation
     * (`conversations.agent`), not per project, so one project can use both Claude and Codex.
     * Hence one preset per CLI rather than a single preset. The old single-configuration format
     * remains readable (`readProjectDefaults`).
     */
    defaultConfig: text('default_config'),
    /**
     * Manual sidebar order, rewritten in bulk by drag and drop. A new project gets a position
     * above the existing maximum so it appears at the end rather than in the middle.
     */
    position: integer('position').notNull().default(0),
    /**
     * Where project instructions live: in Sillage (`sillage`), injected into both CLIs while
     * repository `CLAUDE.md` and `AGENTS.md` files are hidden, or in the repository (`repo`),
     * where CLIs read them themselves. Set at creation; null for older projects, resolved from
     * the directory (see `instructions/store.ts`).
     */
    instructionsMode: text('instructions_mode').$type<InstructionsMode>(),
    /**
     * Capture workspace state before and after every turn (hidden git refs) to show what the
     * turn changed and allow restoring it. Enabled by default; disable for repositories so
     * large that capture noticeably delays sending a message.
     */
    turnCheckpoints: integer('turn_checkpoints', { mode: 'boolean' }).notNull().default(true),
    /**
     * Where agent memory lives: in Sillage (one directory per project, shared across CLIs and
     * worktrees), or managed by each CLI (`native`, with no Sillage involvement). Set at
     * creation from the account default; `sillage` for older projects.
     */
    memoryMode: text('memory_mode').$type<MemoryMode>().notNull().default('sillage'),
    /**
     * Whether agents may create board tags by naming a new one. On by default so the board
     * classifies itself; turned off once the catalog suits the user, agents then only reuse it.
     */
    agentCardTags: integer('agent_card_tags', { mode: 'boolean' }).notNull().default(true),
    /**
     * Whether this project's sessions may act on the account's other projects through the
     * built-in MCP tools (history, sessions, cards…), for coordination projects such as
     * timesheets. Off by default: a session normally stays within its project. Read on every
     * tool call, so toggling it applies to running sessions too.
     */
    crossProjects: integer('cross_projects', { mode: 'boolean' }).notNull().default(false),
    /**
     * JSON of the owner's explicit agent tool family choices (`AgentToolSettings`); families
     * absent here follow the instance default in `app_settings.agentTools`.
     */
    agentTools: text('agent_tools').notNull().default('{}'),
    archivedAt: timestamp('archived_at'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [index('idx_projects_owner').on(t.ownerId)],
)

/**
 * SILLAGE.md: instructions maintained by Sillage, shared by every CLI, injected into each
 * session's system prompt. One global row (`id` = `global`), one per project (`id` = project ID)
 * and one per account for its personal instructions (`id` = `user:<account ID>`, see
 * `personalInstructionsId` in the protocol).
 *
 * Stored in the database rather than a file for the same reason as project images: the MCP
 * server, which rewrites it at an agent's request, only has database access.
 */
export const instructions = sqliteTable('instructions', {
  id: text('id').primaryKey(),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  /** Owner of a personal section: it leaves with the account. */
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  content: text('content').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
  /** Last editor: a person, or an agent session using the MCP tools. */
  updatedByUserId: text('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedByConversationId: text('updated_by_conversation_id'),
})

/**
 * A project's image makes it recognizable at a glance in navigation.
 *
 * Kept in its own table rather than a `projects` column: otherwise every project read would
 * fetch the blob, although only the image-serving route needs it. Stored in the database
 * because the MCP server, which sets it on behalf of an agent, only has database access;
 * cascading deletion also removes the image with its project without leaving a file to clean
 * up.
 */
export const projectImages = sqliteTable('project_images', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  mimeType: text('mime_type').notNull(),
  data: blob('data', { mode: 'buffer' }).notNull(),
  /**
   * Set by an agent when the project has no logo. While true, sessions are reminded to replace
   * it once a real logo exists; an image chosen by a person is never provisional.
   */
  provisional: integer('provisional', { mode: 'boolean' }).notNull().default(false),
  /** Also serves as the URL version so the browser cache stays current. */
  updatedAt: timestamp('updated_at').notNull(),
})

export const worktrees = sqliteTable(
  'worktrees',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    path: text('path').notNull(),
    baseRef: text('base_ref').notNull(),
    /** GitHub pull request the tree was opened on, as `owner/name#12` in lowercase; null for any other. */
    pull: text('pull'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').notNull(),
    removedAt: timestamp('removed_at'),
  },
  // Unique among live trees only: a removed one stays for the conversations that worked in it,
  // and must not stop the same name from being created again (the board responder reuses
  // `issue-<n>`). Deleting it was impossible while a conversation still referenced it.
  (t) => [uniqueIndex('idx_worktrees_project_name').on(t.projectId, t.name).where(sql`${t.removedAt} IS NULL`)],
)

/**
 * Files a user chose to leave in a merged worktree: demo setup, a test script, captures. Keyed by
 * path rather than `worktrees.id` because trees created from the shell have no row. The fingerprint
 * covers the exact set shown when keeping; once anything changes the tree is reported again, so
 * keeping can never hide work written afterwards.
 */
export const worktreeKeptFiles = sqliteTable(
  'worktree_kept_files',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    fingerprint: text('fingerprint').notNull(),
    files: integer('files').notNull(),
    keptBy: text('kept_by').references(() => users.id, { onDelete: 'set null' }),
    keptAt: timestamp('kept_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] })],
)

/**
 * Absolute paths a conversation has touched outside its working directory.
 *
 * A session recorded at the project root that writes to `~/projects/x-feature` actually works
 * there: the worktree view cross-references this “wrote in” association with repository
 * worktrees. Updated on journal writes, with a one-time migration backfill, to avoid rescanning
 * millions of events on every read. Separate from `conversations.worktree_id`, which determines
 * the resume cwd and must never be rewritten retroactively.
 */
export const conversationPaths = sqliteTable(
  'conversation_paths',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Absolute path of an edited file or a directory referenced by a command. */
    path: text('path').notNull(),
    lastTs: timestamp('last_ts').notNull(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.path] })],
)

/**
 * Images a journal references by content hash instead of carrying them as base64 (see
 * `events/journal-media.ts`). One file serves every event and conversation showing the same
 * bytes; this table says which conversations still need it, so deleting a conversation lets the
 * collector remove files nobody references any more.
 */
export const journalMedia = sqliteTable(
  'journal_media',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** SHA-256 of the decoded bytes, hex. */
    hash: text('hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.hash] }), index('idx_journal_media_hash').on(t.hash)],
)

/**
 * Board cards: work to do, distinct from the conversation carrying it out.
 *
 * A card outlives its sessions and can have several; a conversation is one execution attempt
 * that ends and is archived. The association lives on `conversations.card_id`, since a
 * conversation handles only one card at a time.
 */
export const cards = sqliteTable(
  'cards',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /**
     * Short displayed/reference number (`#12`), assigned at creation and never reused.
     *
     * A UUID is awkward to type in a message or read in a branch name. The sequence is per
     * project, like issues on a forge.
     */
    number: integer('number').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /**
     * Chosen workflow position. Never called `status`: that word describes a conversation's
     * execution state, and the two must not be confused. Activity and merge state are derived,
     * so they have no column here.
     */
    column: text('column').$type<CardColumn>().notNull(),
    /** Ascending manual order within the column. Rewritten in bulk by drag and drop. */
    position: integer('position').notNull().default(0),
    /**
     * Arrival in the current column, for the board's arrival ordering.
     *
     * Maintained by two SQLite triggers (migration 0047) rather than code: a card changes
     * columns through the UI, an agent via the MCP server, GitHub sync, or its first session
     * starting. Missing any of these paths would silently corrupt ordering. `updatedAt` is
     * unsuitable: fixing a typo in the description is not an arrival.
     */
    columnEnteredAt: timestamp('column_entered_at'),
    /**
     * Worktree whose merge moved the card to “Done”. Remembered so it happens only once:
     * someone moving the card back to in-progress has their reasons, and the merged worktree
     * must not move it back on every calculation.
     */
    doneByMerge: text('done_by_merge'),
    /**
     * Topic the card belongs to, if any; sessions launched from it start in that topic.
     *
     * No foreign key, like `conversations.cardId`: adding one makes SQLite rebuild the table. The
     * topic deletion route clears the column itself.
     */
    topicId: text('topic_id'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_cards_project_number').on(t.projectId, t.number),
    index('idx_cards_project_column').on(t.projectId, t.column, t.position),
  ],
)

/**
 * Board tags, defined per project and shared by its cards.
 *
 * `nameKey` is the trimmed lowercase name: uniqueness ignores case so `Bug` and `bug` cannot
 * coexist, a sprawl agents would otherwise create. The description says when the tag applies;
 * agents read it to classify consistently rather than guessing from the name.
 */
export const cardTags = sqliteTable(
  'card_tags',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    /** `#rrggbb`, from the shared palette. */
    color: text('color').notNull(),
    description: text('description').notNull().default(''),
    /** Person who created it, or the account an agent acted for. */
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** Creating session for agent-made tags, so the user can see where a tag came from. */
    createdByConversationId: text('created_by_conversation_id'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [uniqueIndex('idx_card_tags_project_key').on(t.projectId, t.nameKey)],
)

export const cardTagLinks = sqliteTable(
  'card_tag_links',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => cardTags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.tagId] }), index('idx_card_tag_links_tag').on(t.tagId)],
)

/**
 * A project's topics: named, coloured groups of its sessions and cards, for work spread over
 * several subjects (or repositories) in one project.
 *
 * Unlike tags, a session or card has at most one topic: it is a place in the session list, not a
 * label. Like tags, names are unique regardless of case (`nameKey`) so agents reuse a topic
 * rather than create a near duplicate, and members of a shared project may create them: they
 * organise work, they configure nothing.
 */
export const topics = sqliteTable(
  'topics',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    /** `#rrggbb`, from the tag palette. */
    color: text('color').notNull(),
    /** Ascending order of the headings in the session list. */
    position: integer('position').notNull().default(0),
    /** Person who created it, or the account an agent acted for. */
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** Creating session for agent-made topics, so the user can see where one came from. */
    createdByConversationId: text('created_by_conversation_id'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [uniqueIndex('idx_topics_project_key').on(t.projectId, t.nameKey), index('idx_topics_project').on(t.projectId, t.position)],
)

/**
 * `#12` references found in a card description, rewritten on every save.
 *
 * Derived from text, like the search index from the journal: it contains nothing absent from
 * the description and answers “who references me” without scanning every description in the
 * project.
 *
 * The target cascades like the source: a deleted card must not leave a dangling backlink. The
 * text keeps its `#12`, displayed as a dead reference rather than removed from the prose.
 */
export const cardRefs = sqliteTable(
  'card_refs',
  {
    sourceId: text('source_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    targetId: text('target_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.targetId] }), index('idx_card_refs_target').on(t.targetId)],
)

/** Explicit relationships, independent of mentions derived from the description. */
export const cardRelations = sqliteTable(
  'card_relations',
  {
    id: text('id').primaryKey(),
    sourceId: text('source_id').notNull().references(() => cards.id, { onDelete: 'cascade' }),
    targetId: text('target_id').notNull().references(() => cards.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<StoredCardRelationKind>().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_card_relations_unique').on(t.sourceId, t.targetId, t.kind),
    index('idx_card_relations_target').on(t.targetId),
  ],
)

/**
 * GitHub pull requests a person linked to a card. Those its sessions follow are found through
 * `pull_request_watches` instead. The title is GitHub's when linked: a reader without a token
 * still needs to know which one it is.
 */
export const cardPulls = sqliteTable(
  'card_pulls',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    /** `owner/name`, in lowercase. */
    repo: text('repo').notNull(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.repo, t.number] }), index('idx_card_pulls_pull').on(t.repo, t.number)],
)

/**
 * What a session learned or did on a card that the next session needs to know.
 *
 * An append-only stream, unlike the description: the description states the work and is
 * maintained by a person; notes are its history, written mostly by agents. Combining them would
 * let a session report erase the instructions it was supposed to follow.
 *
 * Every note records its author and time. This addresses the concern about the memory store in
 * this roadmap: an anonymous, undated note ages silently and eventually misleads; a note signed
 * by a dated session carries its own context.
 */
export const cardNotes = sqliteTable(
  'card_notes',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    /**
     * Author session, null for a manually written note. No cascade: a work report survives
     * deletion of the conversation that produced it; at that point it becomes the only record.
     */
    conversationId: text('conversation_id'),
    userId: text('user_id').references(() => users.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at').notNull(),
    /**
     * GitHub comment copied into this note, or created when it was published. With
     * `externalAuthor`, it was written on GitHub; without it, it is a Sillage note published
     * there.
     */
    externalId: text('external_id'),
    externalAuthor: text('external_author'),
    externalUrl: text('external_url'),
    /** Publication as a comment on the card's issue; null for a local note. */
    publication: text('publication').$type<CardNotePublication>(),
    publicationError: text('publication_error'),
    /**
     * Structured column change written by `move_card` next to its English body, so the
     * interface can word it in the reader's language. Null for ordinary notes and for move
     * notes written before this column existed.
     */
    move: text('move', { mode: 'json' }).$type<CardNoteMove>(),
  },
  (t) => [
    index('idx_card_notes_card').on(t.cardId, t.createdAt),
    uniqueIndex('idx_card_notes_external').on(t.cardId, t.externalId),
    index('idx_card_notes_publication').on(t.publication),
  ],
)

/**
 * A project board linked to issues from a GitHub repository.
 *
 * One row per project: a board follows one source, otherwise two `#12` issues from different
 * repositories would compete for the same card. Local cards are unaffected; they coexist and
 * never leave on their own.
 */
export const boardLinks = sqliteTable('board_links', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  provider: text('provider').$type<'github'>().notNull().default('github'),
  /** `owner/name`. Immutable: linking another repository requires unlinking this one. */
  repo: text('repo').notNull(),
  /**
   * Account whose github.com credential reads and writes. Issues created from Sillage use its
   * identity, like content its agents already push.
   */
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  labelFilter: text('label_filter').notNull().default(''),
  closedDays: integer('closed_days').notNull().default(14),
  newCards: text('new_cards').$type<BoardNewCards>().notNull().default('local'),
  progressLabel: text('progress_label').notNull().default('in progress'),
  reviewLabel: text('review_label').notNull().default('review'),
  /** An issue opened on GitHub without a session marker opens a session on its card. */
  onIssue: integer('on_issue', { mode: 'boolean' }).notNull().default(false),
  issueInstructions: text('issue_instructions').notNull().default(''),
  /** A comment without a session marker is delivered to its issue's session. */
  onComment: integer('on_comment', { mode: 'boolean' }).notNull().default(false),
  commentInstructions: text('comment_instructions').notNull().default(''),
  commentDelivery: text('comment_delivery').$type<BoardCommentDelivery>().notNull().default('queue'),
  replyStyle: text('reply_style').notNull().default(''),
  identity: text('identity').$type<BoardIdentity>().notNull().default('ai'),
  signature: text('signature').notNull().default(''),
  sessionAgent: text('session_agent').$type<AgentKind>().notNull().default('claude'),
  /** JSON `AgentConfig`; NULL uses project settings for that CLI, read at launch. */
  sessionConfig: text('session_config'),
  workspace: text('workspace').$type<BoardWorkspace>().notNull().default('worktree'),
  maxSessionsPerHour: integer('max_sessions_per_hour').notNull().default(10),
  /** Maintenance sessions may request a human decision. */
  decisionsEnabled: integer('decisions_enabled', { mode: 'boolean' }).notNull().default(false),
  decisionMaxHours: integer('decision_max_hours').notNull().default(24),
  /**
   * Issues manually removed from the board, as JSON. Deleting their cards alone would not
   * suffice: the next sync would recreate them.
   */
  hiddenIssues: text('hidden_issues').notNull().default('[]'),
  /** Latest GitHub `updated_at` already read, the starting point for the next read. */
  cursor: text('cursor'),
  lastSyncedAt: timestamp('last_synced_at'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
})

/**
 * The issue mirrored by a card.
 *
 * A separate table rather than `cards` columns: most cards are local and have none of this.
 * `title`, `body`, `state` and `labels` retain GitHub's values from the last read. Comparing
 * them with the card reveals who changed what, without maintaining flags in every route that
 * touches a card.
 */
export const cardIssues = sqliteTable(
  'card_issues',
  {
    cardId: text('card_id')
      .primaryKey()
      .references(() => cards.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    provider: text('provider').$type<'github'>().notNull().default('github'),
    repo: text('repo').notNull(),
    number: integer('number').notNull(),
    url: text('url').notNull(),
    author: text('author'),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    /** Session marker removed from the body on read and restored on write. */
    marker: text('marker'),
    state: text('state').$type<'open' | 'closed'>().notNull(),
    stateReason: text('state_reason'),
    /** JSON label names. */
    labels: text('labels').notNull().default('[]'),
    remoteUpdatedAt: text('remote_updated_at').notNull(),
    closedAt: timestamp('closed_at'),
    /** Local again: sync no longer touches it, and the issue lives independently. */
    detached: integer('detached', { mode: 'boolean' }).notNull().default(false),
    /**
     * Conversation replying to this issue's comments: later comments arrive as messages instead
     * of opening a new session with no memory each time.
     */
    responderId: text('responder_id'),
  },
  (t) => [uniqueIndex('idx_card_issues_number').on(t.projectId, t.provider, t.repo, t.number)],
)

/**
 * A message from one session to another in the same project.
 *
 * Deposited by the MCP server, which only has database access, and delivered by the daemon,
 * which alone owns the runners: this table is the mailbox between the two processes. Null
 * `deliveredAt` means “not yet delivered”, which is what the relay scans.
 *
 * No foreign key to `conversations`: an exchange stays readable to the surviving session when
 * the other is deleted, just as a card note outlives its author.
 */
export const sessionMessages = sqliteTable(
  'session_messages',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    fromConversationId: text('from_conversation_id').notNull(),
    toConversationId: text('to_conversation_id').notNull(),
    /**
     * `message` from one session to another; `broadcast` to all working sessions; `done`,
     * written by the relay, announces that a watched session has finished.
     */
    kind: text('kind', { enum: ['message', 'broadcast', 'done'] }).notNull().default('message'),
    body: text('body').notNull(),
    /** Message this one replies to, used to count exchange depth. */
    replyTo: text('reply_to'),
    createdAt: timestamp('created_at').notNull(),
    /**
     * Set when the relay holds a message instead of waking the recipient. Ensures the hold is
     * announced only once in its thread, including across daemon restarts.
     */
    heldAt: timestamp('held_at'),
    deliveredAt: timestamp('delivered_at'),
    /**
     * `steer` injected into an open turn, `queue` queued behind it, `wake` opening a turn,
     * `read` read by the tool before delivery, `failed` when delivery failed: no retries, to
     * avoid repeatedly launching a CLI that refuses to start, but still readable through the
     * tool. The last three are not deliveries: `discarded` dismissed by a person, `expired`
     * held too long, `skipped` an announcement arriving after the recipient stopped working.
     */
    deliveredVia: text('delivered_via', {
      enum: ['steer', 'queue', 'wake', 'read', 'failed', 'discarded', 'expired', 'skipped'],
    }),
  },
  (t) => [
    index('idx_session_messages_to').on(t.toConversationId, t.createdAt),
    index('idx_session_messages_pending').on(t.deliveredAt),
  ],
)

/**
 * A session requesting notification when another finishes its work.
 *
 * Instead of repeatedly calling `list_sessions`, which costs a turn per check, the relay
 * watches and deposits a `done` message at the right time.
 */
export const sessionWatches = sqliteTable(
  'session_watches',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    watcherConversationId: text('watcher_conversation_id').notNull(),
    targetConversationId: text('target_conversation_id').notNull(),
    createdAt: timestamp('created_at').notNull(),
    /** Set when the `done` message is deposited or the watch expires. */
    firedAt: timestamp('fired_at'),
  },
  (t) => [index('idx_session_watches_open').on(t.firedAt)],
)

/**
 * A session request to the daemon: start another session, create a card, read the model
 * catalog.
 *
 * The same mailbox pattern as `session_messages`, but with a response: the MCP server deposits
 * the request, then waits for the daemon to write its result because the agent needs it to
 * continue (the new session ID, or available models after naming an invalid one). Only the
 * daemon owns the CLI catalog, runners and worktree creation.
 *
 * Kept after processing to record who launched what, allowing launch-chain depth to be
 * calculated.
 */
export const agentRequests = sqliteTable(
  'agent_requests',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' }),
    /**
     * Requesting conversation. No foreign key, like inter-session messages. Empty for requests
     * from a sessionless MCP client (`user_id` then determines whose behalf to act on): a local
     * CLI connected to the whole instance; see `docs/mcp.md`.
     */
    conversationId: text('conversation_id').notNull(),
    /** Account to act on behalf of when no conversation is requesting. */
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: [
        'create_project',
        'attach_project_folder',
        // Written by the daemon so other tabs see the new image; the MCP server only resolves the path.
        'set_project_image',
        'delete_project',
        'continue_in_project',
        'move_session',
        'find_files',
        'write_personal_memory',
        'delete_personal_memory',
        'start_session',
        'rename_session',
        'set_topic',
        'create_card',
        'update_card',
        'link_cards',
        'unlink_cards',
        'attach_card',
        'detach_card',
        'list_models',
        'schedule_task',
        'list_schedules',
        'update_schedule',
        'run_schedule',
        'register_action',
        'remove_action',
        'run_action',
        // Reads the latest run from the daemon's terminal buffers or the unit's journal.
        'read_action_output',
        // The project's panel terminals, read only.
        'list_terminals',
        'read_terminal',
        // An automation launched by a call bearing this session's marker:
        // the row preserves lineage so chain limits apply.
        'webhook_launch',
        'request_decision',
        'withdraw_decision',
        // An autonomous session tells the owner of its task or board something, with files.
        'notify_user',
        // Proposes a registry entry; the user confirms it in the conversation.
        'install_mcp_server',
        // Skill library: search reaches skills.sh, a proposal clones the repository; the user confirms.
        'search_skills',
        'install_skill',
        // Posts a card that walks the owner through linking their own browser.
        'offer_user_browser',
        // Lists the browser profiles the session may act in, or points its browser tools at one.
        'list_browser_profiles',
        'use_browser_profile',
        // Asks the user to sign in to a site in the session's browser, from a card (card #234).
        'request_browser_signin',
        // Asks the user for a forge token after a git command failed for want of one, from a card.
        'request_git_access',
        'create_automation',
        // Operations on an existing session, on behalf of an account: used by a sessionless MCP
        // client (`docs/mcp.md`), which has no runner to perform them itself.
        'message_session',
        'steer_session',
        'interrupt_session',
        'reply_session',
        // Worktrees: git and worktree progress live only in the daemon.
        'watch_pull_request',
        'list_pull_request_watches',
        'update_pull_request_watch',
        'get_pull_request_watch_settings',
        'update_pull_request_watch_settings',
        'create_worktree',
        'list_worktrees',
        'remove_worktree',
        // Title or hide a dev server's thread card; previews are computed in the daemon.
        'describe_preview',
        // The welcome conversation's agent: a settings card, a setting applied in the person's
        // place, a highlighted part of the interface (card 285).
        'show_welcome_card',
        'apply_user_setting',
        'show_interface',
        // Offers to turn on a feature the person's profile left out of their interface (card 285).
        'propose_feature',
        // A guided review's reading session: the change it reads and the guide it writes (card 361).
        'read_review_change',
        'publish_review_guide',
        // Not a tool: the server says that the agent it was given to started it (docs/ACP-AGENTS.md).
        'mcp_started',
      ],
    }).notNull(),
    /** Tool arguments as JSON, exactly as supplied by the agent. */
    payload: text('payload').notNull(),
    createdAt: timestamp('created_at').notNull(),
    /**
     * Set by the daemon when it starts handling the request, before any effect. A request claimed
     * but never settled was cut by a restart: it is closed as interrupted, never run again, since
     * its effects (a session, a GitHub issue) may already exist. The MCP caller that gives up
     * waiting cancels only an unclaimed request, so a retry cannot run alongside it.
     */
    claimedAt: timestamp('claimed_at'),
    /** Set by the daemon when the request is processed, whether successful or not. */
    settledAt: timestamp('settled_at'),
    /** Text returned to the agent: the outcome, or what prevented it. */
    result: text('result'),
    isError: integer('is_error', { mode: 'boolean' }).notNull().default(false),
    /** Session created by the request, used to trace a launch chain. */
    launchedConversationId: text('launched_conversation_id'),
  },
  (t) => [
    index('idx_agent_requests_pending').on(t.settledAt),
    index('idx_agent_requests_from').on(t.conversationId, t.kind, t.createdAt),
    index('idx_agent_requests_launched').on(t.launchedConversationId),
  ],
)

export const projectFolders = sqliteTable('project_folders', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
}, (t) => [uniqueIndex('idx_project_folders_project_path').on(t.projectId, t.path)])

/** References to existing folders. Removing a reference or its account never removes files. */
export const explorerFolders = sqliteTable('explorer_folders', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
}, (t) => [uniqueIndex('idx_explorer_folders_user_path').on(t.userId, t.path)])

/** Managed personal directories outlive their conversations. A CLI continuation can reuse its source directory. */
export const personalWorkspaces = sqliteTable('personal_workspaces', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  path: text('path').notNull(),
  createdAt: timestamp('created_at').notNull(),
})

/** Auditable personal-memory edits, including deletions; intentionally independent of session lifetime. */
export const personalMemoryChanges = sqliteTable('personal_memory_changes', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  file: text('file').notNull(),
  before: text('before'),
  after: text('after'),
  conversationId: text('conversation_id'),
  createdAt: timestamp('created_at').notNull(),
}, (t) => [index('idx_personal_memory_changes_user').on(t.userId, t.createdAt)])

/**
 * A model benchmark: one prompt run by several CLI configurations in fresh personal sessions, to
 * compare how they behave rather than what they build in a project.
 *
 * Outside projects on purpose: the question is how a model or effort level performs, not who
 * implements a feature best. Variants are frozen as JSON at creation so that a later catalog or
 * default change cannot alter what ran.
 */
export const benchmarks = sqliteTable(
  'benchmarks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    name: text('name').notNull(),
    prompt: text('prompt').notNull(),
    /** JSON BenchmarkVariant[]: resolved agent configurations, each with a stable id and label. */
    variants: text('variants').notNull(),
    /** Runs per variant. One run says little about a nondeterministic model. */
    repetitions: integer('repetitions').notNull().default(1),
    /** `sequential` keeps latencies comparable; `parallel` finishes sooner at the cost of contention. */
    concurrency: text('concurrency').$type<'sequential' | 'parallel'>().notNull().default('sequential'),
    // Null preserves the legacy mode's limit (1 or 4) for existing benchmarks.
    maxConcurrentRuns: integer('max_concurrent_runs'),
    /** Runs still working beyond this are terminated: a wandering agent must not block the queue. */
    maxDurationMinutes: integer('max_duration_minutes').notNull(),
    /**
     * JSON BenchmarkInput[]: files every run receives as attachments of its first message, copied
     * under the benchmark's data directory at creation. Each run then gets its own attachment
     * rows, exactly as if the user had sent the files in a discussion.
     */
    inputs: text('inputs').notNull().default('[]'),
    /**
     * Script run in each settled run's folder; exit code zero means the run passed. NULL for no
     * check. Stored as content for the same reason as scheduled checks: what ran is what was
     * written. No approval step, unlike scheduled checks: only the account's own interface writes
     * benchmarks, never an agent.
     */
    checkScript: text('check_script'),
    checkTimeoutSeconds: integer('check_timeout_seconds').notNull().default(120),
    /**
     * First benchmark of the series this one reruns; NULL for an original. Points at the root
     * rather than the parent so a series is one query, and reruns of reruns still line up with
     * the benchmark they all repeat. No foreign key: deleting the original keeps its reruns.
     */
    seriesId: text('series_id'),
    /**
     * JSON BenchmarkComparison[]: comparisons kept with the benchmark (two models of the same
     * range, say), featured on shared pages and as slides. NULL for none. Pruned when a variant
     * is removed, so every id names an existing variant.
     */
    comparisons: text('comparisons'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [index('idx_benchmarks_user').on(t.userId, t.createdAt), index('idx_benchmarks_series').on(t.seriesId)],
)

/**
 * A saved starting point for new benchmarks: a lineup, how much it runs, its comparisons, and
 * optionally a prompt and check script. Personal like benchmarks. A table rather than a user
 * settings key: one stored configuration that stops parsing must flag that preset alone, not
 * reset them all at the next settings write.
 */
export const benchmarkPresets = sqliteTable(
  'benchmark_presets',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Trimmed lowercase name: `Frontier` and `frontier` cannot coexist for one account. */
    nameKey: text('name_key').notNull(),
    /** JSON BenchmarkPresetData minus the name, read leniently. */
    data: text('data').notNull(),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
    /** Last benchmark launched from it, to list recently used presets first. */
    lastUsedAt: timestamp('last_used_at'),
  },
  (t) => [uniqueIndex('idx_benchmark_presets_user_key').on(t.userId, t.nameKey)],
)

/**
 * One measured session of a benchmark variant. Pending rows exist from creation so progress can
 * be counted before launch; `metrics` is folded from the journal once, when the run settles.
 */
export const benchmarkRuns = sqliteTable(
  'benchmark_runs',
  {
    id: text('id').primaryKey(),
    benchmarkId: text('benchmark_id')
      .notNull()
      .references(() => benchmarks.id, { onDelete: 'cascade' }),
    variantId: text('variant_id').notNull(),
    /** 1-based index among the variant's repetitions. */
    repetition: integer('repetition').notNull(),
    /** No foreign key: the thread may be deleted while the measurement stays. */
    conversationId: text('conversation_id'),
    /**
     * `checking`: the session settled and the benchmark's script is running in its folder. Reset
     * to `running` at startup so the next sweep settles the run again and reruns the script.
     */
    status: text('status')
      .$type<'pending' | 'running' | 'checking' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled'>()
      .notNull(),
    startedAt: timestamp('started_at'),
    finishedAt: timestamp('finished_at'),
    /** What prevented or interrupted the run, written for direct display. */
    error: text('error'),
    /** CLI version resolved at launch: a rerun months later must say which release answered. */
    cliVersion: text('cli_version'),
    /** JSON BenchmarkRunMetrics, frozen when the run settles; NULL until then. */
    metrics: text('metrics'),
    /**
     * Last assistant text, truncated and copied at settlement. Duplicated from the journal so text
     * benchmarks compare answers without opening every thread, and survive their deletion.
     */
    response: text('response'),
    /** JSON BenchmarkCheckResult; NULL when the benchmark has no script or it did not run. */
    check: text('check'),
    /** JSON BenchmarkDeliverable[]: files found in the run folder at settlement. */
    files: text('files'),
    /**
     * Unguessable capability for the sandboxed preview route. Pages an agent built load their own
     * scripts and styles from a document with an opaque origin, which carries no session cookie:
     * the token, not the session, authorizes those reads.
     */
    previewToken: text('preview_token'),
    /**
     * Human rating from 1 to 5, given in the outputs view, usually blind. Kept per run rather
     * than per variant: repetitions of one configuration can differ, and the spread is the point.
     */
    rating: integer('rating'),
    ratingNote: text('rating_note'),
    ratedAt: timestamp('rated_at'),
    /**
     * JSON BenchmarkFollowUp[]: corrections sent after settlement, which reopened the run in the
     * same session. NULL when the run never needed one, as before the column existed.
     */
    followUps: text('follow_ups'),
  },
  (t) => [
    index('idx_benchmark_runs_benchmark').on(t.benchmarkId, t.variantId, t.repetition),
    index('idx_benchmark_runs_open').on(t.status),
  ],
)

export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Set only for personal discussions. Its lifetime is independent of conversation deletion. */
    workspaceId: text('workspace_id').references(() => personalWorkspaces.id),
    /** NULL means the project root or managed personal directory. */
    worktreeId: text('worktree_id').references(() => worktrees.id),
    /**
     * Card this conversation handles, if any.
     *
     * An association, not merely a mention: quoting `#12` in a message provides model context
     * without committing the conversation, whereas this column determines card activity.
     * Confusing the two would count a session towards neighboring work it only mentioned.
     *
     * No cascade: deleting a card does not erase the conversations that handled it; they become
     * ordinary conversations again.
     */
    cardId: text('card_id'),
    /**
     * Topic the conversation sits under in the session list, if any.
     *
     * No foreign key, like `cardId`: adding one makes SQLite rebuild this table. Deleting a topic
     * clears the column; moving the conversation to another project too, since topics belong to
     * one project.
     */
    topicId: text('topic_id'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    /**
     * True as soon as the user renames it: the CLI's suggested title must never overwrite it
     * behind their back.
     */
    titleSetByUser: integer('title_set_by_user', { mode: 'boolean' }).notNull().default(false),
    /** An explicit agent title takes precedence over later native CLI summaries. */
    titleSetByAgent: integer('title_set_by_agent', { mode: 'boolean' }).notNull().default(false),
    // Derived from the protocol enum: adding a CLI does not require changing
    // the column, and the two lists cannot drift apart.
    agent: text('agent').$type<AgentKind>().notNull(),
    /** Native CLI ID, for `--resume` or `thread/resume`. */
    agentSessionId: text('agent_session_id'),
    /**
     * JSON digest of each part of Sillage's instructions this native session received in a message,
     * for an added agent without a channel of their own; NULL when it received none. Cleared
     * wherever `agentSessionId` is: a new native session has read nothing.
     */
    instructionsSent: text('instructions_sent'),
    /**
     * Conversation this one was forked from, if any.
     *
     * No cascade: deleting the original must not delete its branches, which are full
     * conversations in their own right. The reference becomes orphaned and the UI simply stops
     * displaying the origin.
     */
    forkedFromId: text('forked_from_id'),
    /**
     * Conversation this one continues in another CLI, if any.
     *
     * Unlike a fork, the agent does not resume native history; it receives a selection from the
     * thread stored in `conversation_handoffs`. No cascade, like `forkedFromId`: the
     * continuation outlives the original.
     */
    handoffFromId: text('handoff_from_id'),
    /**
     * API token that created the conversation, for auditing and to let `GET /api/v1/tasks`
     * return what a caller launched. No cascade: deleting a token does not erase conversations
     * it opened.
     */
    createdByTokenId: text('created_by_token_id'),
    /**
     * Original token label, frozen at creation. NULL means “created in the UI”.
     *
     * Deliberately duplicated from the token so the sidebar keeps its marker after the token is
     * deleted.
     */
    originLabel: text('origin_label'),
    /** A key can launch through either endpoint. Unknown for older key-based launches. */
    originTransport: text('origin_transport').$type<SessionTransport>(),
    /**
     * Scheduled task whose run opened this conversation, if any.
     *
     * Keeps it out of the main list: an hourly task would add twenty-four rows a day, so the
     * sidebar groups them under their task instead. The exact run is found through
     * `scheduled_runs.conversation_id`.
     *
     * No cascade, like `cardId`: deleting a task does not erase its runs' output. The deletion
     * route clears the column and archives the threads, which become ordinary conversations
     * again.
     */
    scheduleId: text('schedule_id'),
    /**
     * Benchmark whose run opened this conversation, if any.
     *
     * Same role as `scheduleId` for personal conversations: runs are grouped under their
     * benchmark instead of appearing among discussions, and they skip personal memory so one
     * variant cannot feed the next. No cascade: the benchmark deletion route removes its runs'
     * conversations itself, together with their journals.
     */
    benchmarkId: text('benchmark_id'),
    /**
     * The welcome conversation, where an agent sets Sillage up with the person (card 285): a
     * personal discussion whose agent follows the welcome plan, gets the welcome tools, and may use
     * only Sillage's tools.
     */
    welcome: integer('welcome', { mode: 'boolean' }).notNull().default(false),
    /** JSON AgentConfig. */
    config: text('config').notNull(),
    status: text('status')
      .$type<'idle' | 'running' | 'awaiting_input' | 'interrupted' | 'error'>()
      .notNull(),
    /**
     * When `status` last took a different value, for the session list's "running for 4 min" or
     * "idle for 2 h". Null on conversations whose status has not changed since the column was
     * added: readers fall back to `updatedAt`.
     */
    statusChangedAt: timestamp('status_changed_at'),
    /**
     * Start of the latest main-thread message in plain text, and who wrote it, so the session list
     * can quote it without reading journals. Written with the message's journal entry; null before
     * the first message.
     */
    lastExcerpt: text('last_excerpt'),
    lastExcerptRole: text('last_excerpt_role').$type<'user' | 'assistant'>(),
    /**
     * Active background jobs and loops, as described by the latest `background.updated` and
     * `loops.updated`.
     *
     * Persisted even though they belong to the CLI process and die with it: they are the only
     * indication that an `idle` conversation is still working. Status resets at the end of a
     * turn, not the end of the work. Without them, answering “is this session working?”
     * requires folding each conversation's journal, prohibitively expensive when listing
     * several.
     *
     * Reset at startup by `recoverInterrupted`: the processes died with the daemon, so any
     * nonzero value read at boot is stale.
     */
    backgroundCount: integer('background_count').notNull().default(0),
    loopCount: integer('loop_count').notNull().default(0),
    lastSeq: integer('last_seq').notNull().default(0),
    /**
     * Latest `seq` worth notifying the reader about, used to determine unread state.
     *
     * Separate from `lastSeq` because the journal also advances on its own: a cooling session
     * or usage report is written after everyone leaves. Counting these marked 57 out of 80
     * conversations unread with nothing to read. See `NOTABLE` in `EventLog` for the selected
     * events.
     */
    lastNotableSeq: integer('last_notable_seq').notNull().default(0),
    /**
     * Volume metrics maintained on journal writes.
     *
     * Persisted for the same reason as `backgroundCount`: the sidebar displays them for
     * unopened conversations, and recalculating requires folding each journal, prohibitively
     * expensive when listing several.
     *
     * `turnCount` counts turns, one per user message: the marks on the navigation ruler.
     * Counting agent messages would count steps, since each tool call produces one.
     *
     * This follows thread segmentation, not runner lifecycle: it differs from `turn.started` in
     * both directions, since a turn can open without a message and steering can add a message
     * without opening a turn.
     */
    turnCount: integer('turn_count').notNull().default(0),
    /** Journal size on disk, including payloads and `raw`. */
    journalBytes: integer('journal_bytes').notNull().default(0),
    /**
     * Whether journal images predating `journal_media` were moved out of this journal. Read by the
     * background migration only; new events are written without base64 images anyway.
     */
    journalMediaMoved: integer('journal_media_moved', { mode: 'boolean' }).notNull().default(false),
    /**
     * When the storage retention removed this journal's full tool outputs and native lines
     * (`storage/retention.ts`); null while the journal is complete.
     */
    journalLightenedAt: timestamp('journal_lightened_at'),
    /**
     * Latest context-window usage reported by the CLI, and model of the latest opened session.
     * NULL until the CLI reports it.
     *
     * Separate from `inputTokens`/`outputTokens`, which accumulate billing from the start:
     * context resets at each compaction and indicates when the next one will occur.
     */
    contextUsedTokens: integer('context_used_tokens'),
    contextMaxTokens: integer('context_max_tokens'),
    /** Where the CLI compacts on its own (`usage.updated` `autoCompactTokens`); NULL when unknown or off. */
    contextCompactTokens: integer('context_compact_tokens'),
    model: text('model'),
    costUsd: real('cost_usd').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    /**
     * Ascending manual order within the project, rewritten by drag and drop. A new conversation
     * gets a position below the existing minimum so it appears first, as with the previous date
     * sort.
     */
    position: integer('position').notNull().default(0),
    archivedAt: timestamp('archived_at'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [
    index('idx_conversations_project').on(t.projectId, t.position),
    index('idx_conversations_user').on(t.userId),
    index('idx_conversations_schedule').on(t.scheduleId),
    index('idx_conversations_benchmark').on(t.benchmarkId),
  ],
)

// Two tables below come from a first browser extension, since removed. Migrations 0084-0085 that
// create them are published and applied, and the release before 0087 still reads them, so they
// stay declared, unused, until a later release drops them once rolling back past 0087 is moot.

/** Unused: the first extension's per-conversation grants. */
export const personalBrowsers = sqliteTable('personal_browsers', {
  conversationId: text('conversation_id').primaryKey().references(() => conversations.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  paused: integer('paused', { mode: 'boolean' }).notNull().default(true),
  createdAt: timestamp('created_at').notNull(),
})

/**
 * A browser linked to an account through the Sillage extension (`apps/server/src/user-browser`).
 * The table first served the removed extension; its rows have no secret and are deleted by the
 * migration that added one.
 */
export const browserDevices = sqliteTable('browser_devices', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** “Chrome · macOS”, as the extension describes its browser. */
  name: text('name').notNull(),
  /** Digest of the secret: keeps a device unique without being the key. */
  tokenHash: text('token_hash').notNull().unique(),
  /**
   * HMAC key of the handshake, in cleartext like webhook secrets: the daemon must sign with it as
   * well as verify, so a digest would not do.
   */
  secret: text('secret'),
  createdAt: timestamp('created_at').notNull(),
  lastSeenAt: timestamp('last_seen_at'),
}, (t) => [index('idx_browser_devices_user').on(t.userId)])

/** Unused: the first extension's remembered destination per conversation. */
export const browserDeviceDestinations = sqliteTable('browser_device_destinations', {
  conversationId: text('conversation_id').primaryKey().references(() => conversations.id, { onDelete: 'cascade' }),
})

/**
 * Context passed to a conversation continuing another in a different CLI.
 *
 * Frozen at creation, as a fork freezes the journal: the source may continue afterwards, but
 * the continuation starts from that moment's state. Stored separately because it can reach 64
 * KB and is only needed at CLI startup, whereas the conversation row is read on every listing.
 */
export const conversationHandoffs = sqliteTable('conversation_handoffs', {
  conversationId: text('conversation_id')
    .primaryKey()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  fromConversationId: text('from_conversation_id').notNull(),
  /** Last source `seq` included, recording how much the continuation has seen. */
  throughSeq: integer('through_seq').notNull(),
  budgetTokens: integer('budget_tokens').notNull(),
  /** Block injected into the CLI verbatim. */
  text: text('text').notNull(),
  createdAt: timestamp('created_at').notNull(),
})

/** Pending moves survive daemon restarts; completed entries retain the old workspace for history links. */
export const conversationProjectMoves = sqliteTable('conversation_project_moves', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  /** NULL for a personal discussion. Recheck consent if visibility changes while waiting. */
  fromProjectId: text('from_project_id'),
  allowShared: integer('allow_shared', { mode: 'boolean' }).notNull().default(false),
  nextPrompt: text('next_prompt'),
  toProjectId: text('to_project_id').notNull(),
  fromCwd: text('from_cwd').notNull(),
  throughSeq: integer('through_seq'),
  createdAt: timestamp('created_at').notNull(),
  completedAt: timestamp('completed_at'),
  error: text('error'),
}, (t) => [
  index('idx_conversation_project_moves_history').on(t.conversationId, t.createdAt),
  uniqueIndex('idx_conversation_project_moves_pending').on(t.conversationId).where(sql`${t.completedAt} IS NULL`),
])

/**
 * Scheduled tasks: a prompt the daemon replays at a fixed cadence, each run in a fresh session.
 *
 * Managed by Sillage because no CLI has a durable local scheduler: Claude's `CronCreate` dies
 * with its session, and Codex has none. The daemon runs continuously.
 */
export const scheduledTasks = sqliteTable(
  'scheduled_tasks',
  {
    id: text('id').primaryKey(),
    /** NULL for a personal task: it belongs to its creator alone and runs in `workspaceId`. */
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' }),
    /**
     * A personal task's own directory, set at creation and shared by all its runs, so a run finds
     * what the previous one left there. NULL for a project task, which runs at the project root.
     */
    workspaceId: text('workspace_id').references(() => personalWorkspaces.id),
    /** Account on whose behalf runs open: the task creator. */
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    agent: text('agent').$type<AgentKind>().notNull(),
    /**
     * JSON AgentConfig: model, effort and permissions, frozen per task.
     *
     * A copy rather than project defaults reread on every run: nobody is at the keyboard to
     * answer permission requests, so a run must use the safeguards chosen at task creation, not
     * today's settings.
     */
    config: text('config').notNull(),
    prompt: text('prompt').notNull(),
    /** JSON `ScheduleCadence`: interval, cron expression or one-time date. */
    cadence: text('cadence').notNull(),
    /** `fresh`: a new session per run. Currently the only mode. */
    executionMode: text('execution_mode').$type<'fresh'>().notNull().default('fresh'),
    /** What to do when a run is due while the previous one is still running. */
    overlapPolicy: text('overlap_policy').$type<'skip' | 'wait'>().notNull().default('skip'),
    /** The run is interrupted beyond this limit: nothing else would stop a wandering agent. */
    maxDurationMinutes: integer('max_duration_minutes').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** Conversation that created the task through `schedule_task`; NULL from the UI. */
    createdByConversationId: text('created_by_conversation_id'),
    /**
     * Check script run before the LLM turn; NULL for no check. Its exit code decides whether to
     * launch, and its output joins the prompt (see `scheduler/check.ts`).
     *
     * Stores content, not a path: the daemon executes it outside any session, and this exact
     * text is what gets approved. A file could change afterwards, including by a run executing
     * without permission prompts.
     */
    checkScript: text('check_script'),
    checkTimeoutSeconds: integer('check_timeout_seconds').notNull().default(120),
    /**
     * Human script approval. NULL while an agent-written or edited script remains unreviewed:
     * the run is then skipped, including both script and LLM.
     */
    checkApprovedAt: timestamp('check_approved_at'),
    /** Conversation that proposed the current script; NULL when it comes from the UI. */
    checkProposedBy: text('check_proposed_by'),
    /** Runs may request a human decision (`request_decision`). */
    decisionsEnabled: integer('decisions_enabled', { mode: 'boolean' }).notNull().default(false),
    decisionMaxHours: integer('decision_max_hours').notNull().default(24),
    lastRunAt: timestamp('last_run_at'),
    /** NULL when nothing remains scheduled: a one-time task already ran. */
    nextRunAt: timestamp('next_run_at'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [
    index('idx_scheduled_tasks_project').on(t.projectId),
    index('idx_scheduled_tasks_due').on(t.enabled, t.nextRunAt),
    index('idx_scheduled_tasks_user').on(t.userId),
  ],
)

/**
 * A scheduled task run, including those that launched nothing.
 *
 * A skipped run or failed launch leaves a row without a conversation: otherwise a task that
 * never starts would look like one that found nothing.
 */
export const scheduledRuns = sqliteTable(
  'scheduled_runs',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => scheduledTasks.id, { onDelete: 'cascade' }),
    /** No foreign key: the thread can be deleted while the run stays in history. */
    conversationId: text('conversation_id'),
    trigger: text('trigger').$type<'schedule' | 'manual' | 'webhook'>().notNull(),
    /** `checking`: the check is running, or its subsequent session is starting. */
    status: text('status')
      .$type<'checking' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'skipped' | 'notified'>()
      .notNull(),
    /** Scheduled time, which `startedAt` exceeds if the daemon was stopped or busy. */
    scheduledFor: timestamp('scheduled_for').notNull(),
    startedAt: timestamp('started_at').notNull(),
    finishedAt: timestamp('finished_at'),
    /** What prevented or interrupted the run, written for direct display. */
    error: text('error'),
    /**
     * Latest agent reply, truncated and copied at the end of the run.
     *
     * Deliberately duplicated from the journal: the next run receives it in its prompt, even if
     * the thread has since been deleted.
     */
    summary: text('summary'),
    /**
     * Check result; NULL if no check ran. Standard output is what the prompt received; standard
     * error is for debugging.
     */
    checkExitCode: integer('check_exit_code'),
    checkOutput: text('check_output'),
    checkStderr: text('check_stderr'),
    checkDurationMs: integer('check_duration_ms'),
  },
  (t) => [
    index('idx_scheduled_runs_task').on(t.taskId, t.startedAt),
    index('idx_scheduled_runs_open').on(t.status),
  ],
)

/**
 * An automation webhook: a scheduled task with cadence `{ kind: 'webhook' }`, launched when an
 * incoming call passes its conditions.
 */
export const automationWebhooks = sqliteTable(
  'automation_webhooks',
  {
    taskId: text('task_id')
      .primaryKey()
      .references(() => scheduledTasks.id, { onDelete: 'cascade' }),
    /** Last segment of the public URL: unguessable, but not a signing secret. */
    token: text('token').notNull(),
    /** Encrypted signing secret (JSON `EncryptedValue`): shown again so it can be copied to the caller. */
    secret: text('secret').notNull(),
    /** JSON `WebhookVerification`. */
    verification: text('verification').notNull(),
    deliveryHeader: text('delivery_header').notNull().default(''),
    /** JSON `AutomationConditions`. */
    conditions: text('conditions').notNull(),
    script: text('script').notNull().default(''),
    subjectPath: text('subject_path').notNull().default(''),
    markerPaths: text('marker_paths').notNull().default('*'),
    maxRunsPerHour: integer('max_runs_per_hour').notNull(),
    /** The circuit breaker tripped and paused the task; NULL after reactivation. */
    trippedAt: timestamp('tripped_at'),
    template: text('template'),
  },
  (t) => [uniqueIndex('idx_automation_webhooks_token').on(t.token)],
)

/**
 * Each call received by a webhook and its outcome: launched, filtered, rejected, and why. Used
 * to refine conditions and replay a call. Bounded per webhook: older calls are removed as new
 * ones arrive.
 */
export const automationDeliveries = sqliteTable(
  'automation_deliveries',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => scheduledTasks.id, { onDelete: 'cascade' }),
    receivedAt: timestamp('received_at').notNull(),
    /** Caller-provided ID used to recognize a replay. */
    deliveryId: text('delivery_id'),
    /** Headers as JSON, excluding those carrying secrets. */
    headers: text('headers').notNull(),
    query: text('query').notNull().default('{}'),
    body: text('body').notNull(),
    bytes: integer('bytes').notNull(),
    truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
    verdict: text('verdict').notNull(),
    /** JSON `DeliveryReason`: a code translated by the UI, plus its parameters. */
    reason: text('reason'),
    subject: text('subject'),
    /** Variables returned by the script, as JSON, for a queued call. */
    vars: text('vars'),
    summary: text('summary'),
    runId: text('run_id'),
    conversationId: text('conversation_id'),
    originConversationId: text('origin_conversation_id'),
  },
  (t) => [
    index('idx_automation_deliveries_task').on(t.taskId, t.receivedAt),
    index('idx_automation_deliveries_queue').on(t.verdict, t.receivedAt),
  ],
)

/**
 * How far each reader has read in each conversation.
 *
 * The journal advances on its own: an agent working while nobody watches produces unseen
 * events, yet its sidebar row looks like a thread that died three weeks ago. Comparing this
 * cursor with `conversations.lastSeq` distinguishes them.
 *
 * Per reader, not per conversation: two accounts in a shared project have read different
 * things. The thread owner has no special status here.
 *
 * Missing row = never opened, so everything is unread. The migration creates an up-to-date row
 * for every existing pair, otherwise the first update would light up everything.
 */
export const conversationReads = sqliteTable(
  'conversation_reads',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Never moves backwards: writes take the maximum of the new and stored values. */
    lastReadSeq: integer('last_read_seq').notNull().default(0),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
)

/**
 * Threads an account has marked as favorites.
 *
 * A table rather than a column, like `conversation_reads` and for the same reason: a favorite
 * belongs to the person who marked it, not the conversation. In shared projects, each sidebar
 * must keep personal bookmarks without imposing them on others. `conversations.pinned` already
 * provides shared thread pinning and remains separate.
 *
 * Purely a navigation aid: auto-archiving ignores it, so a favorited and completed thread is
 * archived like any other.
 */
export const conversationFavorites = sqliteTable(
  'conversation_favorites',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Favorites section order, most recently marked first. */
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
)

/**
 * Projects an account pinned to the top of the picker.
 *
 * Same logic as `conversation_favorites`: a pin is a personal marker, not a project property.
 * Everyone keeps their own order in a shared project. Stored in the database rather than
 * browser `localStorage` to survive device changes or tab cleanup.
 */
export const projectPins = sqliteTable(
  'project_pins',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Pinned section order, oldest pin first. */
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
)

/**
 * Project actions: buttons that launch a command, created in the UI or proposed by an agent
 * through `register_action`.
 *
 * Stored in the database rather than a repository file: Sillage does not impose its tooling on
 * the projects it drives.
 */
export const projectActions = sqliteTable(
  'project_actions',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    description: text('description'),
    kind: text('kind').$type<'task' | 'service'>().notNull(),
    command: text('command').notNull(),
    /** Relative to the worktree where the action runs; NULL for its root. */
    subdir: text('subdir'),
    /** URL template for opening a service, including `{port}`. */
    url: text('url'),
    /**
     * NULL until someone reviews the command: set on creation in the UI, cleared when an agent
     * changes what executes.
     */
    approvedAt: timestamp('approved_at'),
    /** Latest conversation to create or modify it through MCP; NULL from the UI. */
    agentConversationId: text('agent_conversation_id'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [index('idx_project_actions_project').on(t.projectId, t.createdAt)],
)

/**
 * Rare event types that restart recovery, shutdown and turn counts look up by type. Without an
 * index, each lookup walked a whole conversation's journal, and the boot-time one the entire
 * table. Kept narrow so the index stays small next to the journal.
 */
export const LIFECYCLE_EVENT_TYPES = [
  'permission.requested', 'permission.resolved',
  'question.requested', 'question.resolved',
  'plan.review_requested', 'plan.review_resolved',
  'elicitation.requested', 'elicitation.resolved',
  'message.queued', 'message.dequeued',
  'background.updated', 'task.completed',
  'session.ended', 'turn.completed',
] as const

/**
 * The partial index's condition, as SQL literals. SQLite uses a partial index only when the query
 * carries the same term, written identically: queries add `lifecycleEvents()` beside their own
 * type filter. Bound parameters would not match.
 */
export function lifecycleEvents(column: SQL | AnyColumn) {
  return sql`${column} in (${sql.raw(LIFECYCLE_EVENT_TYPES.map((type) => `'${type}'`).join(', '))})`
}

/**
 * The journal (invariant I2). `seq` runs from 1 without gaps per conversation, so
 * `conversations.last_seq` also counts the events; replay pages sent to clients may still skip
 * numbers (SPEC I2 states both). WITHOUT ROWID because the composite primary key already gives
 * the natural read order.
 */
export const events = sqliteTable(
  'events',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    ts: timestamp('ts').notNull(),
    type: text('type').notNull(),
    /** JSON SillageEvent. */
    payload: text('payload').notNull(),
    /** Native CLI JSON, retained for specialized tool renderers. */
    raw: text('raw'),
    /**
     * Origin of `raw` (“claude-agent-sdk@0.3”, “codex-app-server@v2”, etc.).
     *
     * Without it, native payload shape is inferred from `conversations.agent`, which fails
     * across CLI protocol changes: two generations of `raw` then coexist in one thread with no
     * way to tell them apart. Nullable: events predating the stamp retain their agent's current
     * generation until the first version bump.
     */
    rawFormat: text('raw_format'),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.seq] }),
    // Diff lookups must not parse unrelated, potentially huge tool outputs.
    index('idx_events_native_tool').on(t.conversationId, t.type, sql`(${t.payload} ->> '$.toolCallId')`, t.seq)
      .where(sql`${t.type} = 'tool.started' or ${t.type} = 'tool.completed'`),
    // Conversation first, so per-conversation lookups get two equalities and win over the primary
    // key. The boot-time lookup across conversations scans this index, which holds only rare rows.
    index('idx_events_lifecycle').on(t.conversationId, t.type, t.seq).where(lifecycleEvents(t.type)),
  ],
)

/** Reconstructible Claude import progress, committed atomically with journal batches. */
export const claudeTranscriptCursors = sqliteTable('claude_transcript_cursors', {
  conversationId: text('conversation_id').primaryKey().references(() => conversations.id, { onDelete: 'cascade' }),
  journalSeq: integer('journal_seq').notNull(),
  state: text('state').notNull(),
})

/**
 * Unused since card 331: it doubled the journal's `permission.*` events, and what is pending is now
 * read from the journal (`EventLog.openPrompts`), like questions, plans and elicitations. Kept
 * declared, like the tables of the first browser extension above, because the releases before it
 * still write it: dropping it would break permission requests on an automatic rollback. A later
 * release drops it once rolling back past card 331 is moot.
 */
export const permissionRequests = sqliteTable(
  'permission_requests',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** A guess (`lastSeq + 1` before the event was written) that nothing ever read. */
    seq: integer('seq').notNull(),
    toolName: text('tool_name').notNull(),
    input: text('input').notNull(),
    status: text('status')
      .$type<'pending' | 'allowed' | 'denied' | 'expired'>()
      .notNull(),
    decisionScope: text('decision_scope').$type<'once' | 'session' | 'always'>(),
    decidedBy: text('decided_by').references(() => users.id),
    createdAt: timestamp('created_at').notNull(),
    decidedAt: timestamp('decided_at'),
  },
  (t) => [index('idx_permission_requests_pending').on(t.conversationId, t.status)],
)

export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    /**
     * Null until the attachment is sent: it is uploaded before the conversation exists, since
     * the first message creates a conversation.
     */
    conversationId: text('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    /** An attachment belongs to a conversation, a ticket or a notification. */
    cardId: text('card_id').references(() => cards.id, { onDelete: 'set null' }),
    /**
     * A notification's file, its recipient's own copy. Set null when the notification goes
     * (retention purge, project deletion): the orphan purge then removes the file from disk.
     */
    notificationId: text('notification_id').references(() => notificationRecords.id, { onDelete: 'set null' }),
    /** Uploader; ticket files are shared with the project. */
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    /** Determined by content, never by the client-supplied extension. */
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storagePath: text('storage_path').notNull(),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [index('idx_attachments_conversation').on(t.conversationId), index('idx_attachments_card').on(t.cardId), index('idx_attachments_notification').on(t.notificationId)],
)

/**
 * Web Push subscriptions, one per device and account.
 *
 * The browser-provided `endpoint` uniquely identifies the subscription: it is the natural
 * primary key, and two subscriptions to the same endpoint would refer to the same device.
 */
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    endpoint: text('endpoint').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Browser encryption keys required to send it a message. */
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at').notNull(),
    /**
     * VAPID subject for this subscription: the instance's public address, read at subscription
     * time. Apple rejects a `localhost` subject, and a self-hosted instance has no address to
     * provide other than the one used to reach it.
     */
    subject: text('subject'),
  },
  (t) => [index('idx_push_user').on(t.userId)],
)

/**
 * Decisions requested by autonomous sessions (scheduled tasks, automations, board maintenance):
 * deposited without blocking the agent, resolved by a person or the deadline, then delivered to
 * the session as a message.
 *
 * Stored in the database rather than memory like native CLI requests: they may be handled hours
 * later, and a daemon restart must not lose them.
 */
export const decisions = sqliteTable(
  'decisions',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** No foreign key: the decision retains its record when the conversation disappears. */
    conversationId: text('conversation_id').notNull(),
    /** Account that must answer: the owner of the source. */
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sourceKind: text('source_kind').$type<DecisionSourceKind>().notNull(),
    sourceLabel: text('source_label').notNull(),
    taskId: text('task_id'),
    cardId: text('card_id'),
    question: text('question').notNull(),
    context: text('context').notNull().default(''),
    /** JSON labels of the suggested choices. */
    options: text('options').notNull().default('[]'),
    defaultOption: text('default_option'),
    expiresAt: timestamp('expires_at').notNull(),
    status: text('status').$type<DecisionStatus>().notNull(),
    answerOption: text('answer_option'),
    answerText: text('answer_text'),
    answeredBy: text('answered_by'),
    resolvedAt: timestamp('resolved_at'),
    withdrawnReason: text('withdrawn_reason'),
    /**
     * When the answer (or deadline) was delivered to the session. NULL for a resolved decision
     * whose delivery failed: the daemon retries.
     */
    deliveredAt: timestamp('delivered_at'),
    /**
     * For a cleanup proposal (`source_kind = 'worktree'`): the target worktree. The answer goes
     * to no session; it cleans up this tree. Also the key preventing repeated questions for an
     * already resolved tree.
     */
    worktreePath: text('worktree_path'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [
    index('idx_decisions_user_status').on(t.userId, t.status),
    index('idx_decisions_conversation').on(t.conversationId, t.status),
  ],
)

/**
 * What Sillage told each account, for the notification history and Activity's rows. Written by
 * `Notifications.dispatch` before any toast or push and whatever the account's notification
 * settings: those decide what interrupts, not what is kept. Purged after
 * `NOTIFICATION_RETENTION_DAYS`.
 */
export const notificationRecords = sqliteTable(
  'notification_records',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Goes with its project, like the conversations, decisions and tasks it points to. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<NotificationKind>().notNull(),
    sourceType: text('source_type').$type<NotificationSourceType>().notNull(),
    /** No foreign key: the record outlives a deleted conversation or task, as history should. */
    sourceId: text('source_id').notNull(),
    /** The push tag: a repeat merges into the latest unread, unresolved row with the same tag, which keeps its own. */
    tag: text('tag').notNull(),
    /** The producer's own text, shown when `data` is null or unknown to the client. */
    title: text('title').notNull(),
    body: text('body').notNull(),
    url: text('url').notNull(),
    /** JSON `InAppNotification`: facts the client turns into text in the reader's language. */
    data: text('data'),
    /** JSON `NotificationAction[]`: the buttons, replaced with the content when a repeat merges. */
    actions: text('actions').notNull().default('[]'),
    /** The producer's rich text; `body` keeps the plain line for pushes and toasts. */
    markdown: text('markdown'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
    readAt: timestamp('read_at'),
    resolvedAt: timestamp('resolved_at'),
    /** JSON `NotificationActionResult`: set once a button acted, which retires the buttons. */
    actionResult: text('action_result'),
    /** Occurrences merged into the row while it stayed unread: by tag, or as the same message sent again. */
    repeatCount: integer('repeat_count').notNull().default(1),
  },
  (t) => [
    index('idx_notification_records_user').on(t.userId, t.updatedAt),
    index('idx_notification_records_tag').on(t.userId, t.tag),
    index('idx_notification_records_source').on(t.sourceType, t.sourceId),
  ],
)

/**
 * Sources an account silenced (`NotificationMuteDto`): their notifications are kept but interrupt
 * nobody and leave Activity alone. One row per account and source, so the mute stays personal.
 */
export const notificationMutes = sqliteTable(
  'notification_mutes',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sourceType: text('source_type').$type<NotificationSourceType>().notNull(),
    /** No foreign key, like the records: deleting a task removes its mutes explicitly. */
    sourceId: text('source_id').notNull(),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.sourceType, t.sourceId] })],
)

/**
 * Sessions stopped mid-turn by a subscription usage limit, and what Sillage does about them.
 *
 * One row per stop, kept after resolution: the latest row tells whether this session was already
 * resumed once for the current limit, and the thread notice can be explained later. Persistent
 * rather than an in-memory timer so a resume survives a daemon restart, which is exactly when
 * unattended work has nobody to type “continue”.
 */
export const usageLimitResumes = sqliteTable(
  'usage_limit_resumes',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Account whose preferences decide, and who gets the notification: the conversation owner. */
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** When the CLI said the limit lifts; NULL when it did not say. */
    resetsAt: timestamp('resets_at'),
    /** When the session resumes by itself; NULL when it will not. */
    resumeAt: timestamp('resume_at'),
    status: text('status').$type<UsageLimitResumeStatus>().notNull(),
    /** Why there was, or will be, no resume. NULL while scheduled or once resumed. */
    reason: text('reason').$type<UsageLimitResumeReason>(),
    /** Text sent on resume, frozen at scheduling so a later preference change does not alter a pending resume. */
    message: text('message'),
    /**
     * Set on a resumed row when a person writes in the session afterwards. A session that stops
     * again on the limit resumes once more only if someone wrote in between: otherwise it would
     * loop on a limit the CLI misreported.
     */
    supersededAt: timestamp('superseded_at'),
    createdAt: timestamp('created_at').notNull(),
    resolvedAt: timestamp('resolved_at'),
  },
  (t) => [
    index('idx_usage_limit_resumes_status').on(t.status, t.resumeAt),
    index('idx_usage_limit_resumes_conversation').on(t.conversationId, t.createdAt),
  ],
)

/**
 * Sessions a restart or a crash cut mid-turn, and what Sillage did about each. Written as the daemon
 * stops or, after a crash, at recovery; decided at the next start. One undecided row per
 * conversation; settled ones stay, since a crash resume counts until someone writes.
 */
export const restartResumes = sqliteTable(
  'restart_resumes',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    status: text('status').$type<RestartResumeStatus>().notNull(),
    /** Why it waits for its owner; NULL otherwise. */
    reason: text('reason').$type<RestartResumeReason>(),
    /** It was waiting for an answer, lost with its CLI: the agent is told to ask again. */
    awaiting: integer('awaiting', { mode: 'boolean' }).notNull().default(false),
    /** Its message never reached the CLI and waits in the queue, with its own button. */
    undelivered: integer('undelivered', { mode: 'boolean' }).notNull().default(false),
    /** The cut came from a crash rather than an orderly stop. */
    afterCrash: integer('after_crash', { mode: 'boolean' }).notNull().default(false),
    createdAt: timestamp('created_at').notNull(),
    resolvedAt: timestamp('resolved_at'),
    /** Set on a resumed row once a person writes: a later crash may resume the session again. */
    supersededAt: timestamp('superseded_at'),
  },
  (t) => [
    index('idx_restart_resumes_status').on(t.status, t.createdAt),
    index('idx_restart_resumes_conversation').on(t.conversationId, t.createdAt),
  ],
)
export type RestartResumeRow = typeof restartResumes.$inferSelect

/**
 * Instance settings: values shared by everyone that an administrator can change without editing
 * `config.toml` or restarting the service, which would kill child CLI processes.
 *
 * Key-value storage rather than typed columns avoids a migration for every new setting. Values
 * are JSON, and only the access layer needs to know. An absent key means “not configured yet”
 * and leaves the `config.toml` default in effect, preserving it as the entry point for
 * provisioning an instance.
 */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
})

export const userSettings = sqliteTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** JSON: theme, density, display preferences. */
  data: text('data').notNull().default(sql`'{}'`),
})

/**
 * MCP server registry, shared by all CLIs and projects.
 *
 * Declared once here, enabled per conversation through `AgentConfig.mcpServers`. Nothing is
 * written to `~/.claude.json` or Codex's `config.toml`: Sillage passes these servers in memory
 * at each session launch and does not become a co-owner of files it did not write. Accepted
 * consequence: a conversation resumed in a native CLI does not have these servers.
 */
export const mcpServers = sqliteTable('mcp_servers', {
  id: text('id').primaryKey(),
  /**
   * The CLI-side key: two servers sharing a name would silently overwrite each other in the table
   * passed to the CLI. Unique across what one conversation receives, global servers plus its
   * project's, which no index can express since SQLite treats `NULL` values as distinct: the
   * service enforces it, like library skills.
   */
  name: text('name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  /** JSON McpTransport: shape depends on transport; the column need not know it. */
  transport: text('transport').notNull(),
  /**
   * Null for global servers. A project server reaches every conversation of its project without
   * per-conversation selection, and no other project.
   */
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
})

/**
 * One account's OAuth sign-in to one MCP server, encrypted like secrets.
 *
 * Per account even for a global or project server: whoever declares a server does not sign in
 * for everyone. The encrypted JSON holds the registered client, the tokens and the discovered
 * authorization server, all needed to refresh unattended; `expiresAt` and `error` stay clear so
 * lists show the state without decrypting.
 */
export const mcpOAuthConnections = sqliteTable(
  'mcp_oauth_connections',
  {
    serverId: text('server_id').notNull().references(() => mcpServers.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    expiresAt: timestamp('expires_at'),
    error: text('error'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.userId] })],
)

/**
 * Git repositories from which the skill library installs skills.
 *
 * Installation copies a skill and records its commit: subsequent repository changes do not
 * enter agent context until an admin reviews them. Preconfigured sources are inserted by the
 * table-creation migration, not at startup, so a deleted source stays deleted.
 */
export const skillSources = sqliteTable('skill_sources', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Anything `git clone` accepts, including private repositories. */
  url: text('url').notNull(),
  /** Branch or tag. Null means the repository's default branch. */
  ref: text('ref'),
  /** Repository directory to search for skills. Null means the entire repository. */
  subpath: text('subpath'),
  builtin: integer('builtin', { mode: 'boolean' }).notNull().default(false),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastCommit: text('last_commit'),
  lastFetchedAt: timestamp('last_fetched_at'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
})

/**
 * Skill library: what Sillage delivers to CLIs as native skills.
 *
 * Content on disk under `<data>/skill-library` is authoritative: description and body are
 * reread from `SKILL.md`. This table holds what disk does not tell us: scope, activation and
 * origin. The directory is derived from the row; see `skill-library/layout.ts`.
 */
export const librarySkills = sqliteTable(
  'library_skills',
  {
    id: text('id').primaryKey(),
    scope: text('scope', { enum: ['global', 'project'] }).notNull(),
    /** Null for global scope. Cascading deletion does not touch disk; the route handles it. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /**
     * Directory name and frontmatter `name`. Unique across “global + one project”, which no
     * index can express since SQLite treats `NULL` values as distinct: the service enforces it.
     */
    name: text('name').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    sourceId: text('source_id').references(() => skillSources.id, { onDelete: 'set null' }),
    sourcePath: text('source_path'),
    sourceCommit: text('source_commit'),
    /**
     * Skill hash as stored in the source at installation. Compared with the catalog to detect
     * updates; differs from `installedHash` when the skill was renamed on import and its
     * frontmatter rewritten.
     */
    sourceHash: text('source_hash'),
    /** Content hash at installation, used to recognize local changes. */
    installedHash: text('installed_hash'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [index('idx_library_skills_project').on(t.projectId)],
)

/**
 * Instance secret store, encrypted at rest.
 *
 * The name is the primary key: it appears in `{{secret.NOM}}`, and two secrets sharing a name
 * could not be distinguished. Values use AES-256-GCM with the data-directory key; `iv` and
 * `authTag` belong to the ciphertext and need not be secret, but must be kept alongside it.
 */
export const secrets = sqliteTable('secrets', {
  name: text('name').primaryKey(),
  ciphertext: text('ciphertext').notNull(),
  iv: text('iv').notNull(),
  authTag: text('auth_tag').notNull(),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
})

/**
 * Git credentials per user and host, encrypted like secrets.
 *
 * A separate table from `secrets`, not a naming convention within it: secrets are admin-only
 * and feed MCP servers' `{{secret.NOM}}` namespace. Combining them would expose GitHub tokens
 * in the MCP secret picker and prevent non-admin accounts from cloning private repositories.
 *
 * `username` exists because forges expect different values: GitHub ignores it for personal
 * tokens but requires `x-access-token` for installation tokens; GitLab expects `oauth2`.
 * Storing it avoids hardcoding a per-forge mapping.
 */
export const gitCredentials = sqliteTable(
  'git_credentials',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Host only, without scheme or port: `github.com`, `gitlab.example.org`. */
    host: text('host').notNull(),
    username: text('username').notNull(),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  // Only one credential per host and account: two github.com tokens could not
  // be distinguished when git requests one.
  (t) => [uniqueIndex('idx_git_credentials_owner_host').on(t.ownerId, t.host)],
)

/**
 * Additional Claude accounts per user: each has a long-lived OAuth token from `claude
 * setup-token`, encrypted like git credentials.
 *
 * Per user rather than per instance for the same reason as git credentials: it is someone's
 * subscription, and an administrator should not borrow another person's. The label is displayed
 * in the account picker: a token carries no readable email or organization name without
 * spending a turn.
 */
export const claudeAccounts = sqliteTable(
  'claude_accounts',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    /**
     * Secret kind: an OAuth token from `claude setup-token` (subscription, passed in
     * `CLAUDE_CODE_OAUTH_TOKEN`) or a Console API key (usage billing, passed in
     * `ANTHROPIC_API_KEY`). Inferred from the prefix on write and retained so launch does not
     * need to decrypt it to find out.
     */
    kind: text('kind').$type<'oauth' | 'apiKey'>().notNull().default('oauth'),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  // Two identically named accounts would be indistinguishable in the picker.
  (t) => [uniqueIndex('idx_claude_accounts_owner_label').on(t.ownerId, t.label)],
)

/**
 * Additional Codex accounts per user.
 *
 * No secret here, unlike Claude accounts: login lives in `auth.json` under the home Sillage
 * assigns to the account (`<data>/codex-accounts/<id>`), written and refreshed by Codex itself.
 * The row holds only the label and what Codex reported at the last login, so listing accounts
 * does not require launching an app-server.
 */
export const codexAccounts = sqliteTable(
  'codex_accounts',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    /** `chatgpt` or `apiKey` after login; NULL while the home is empty. */
    authMode: text('auth_mode').$type<'chatgpt' | 'apiKey'>(),
    email: text('email'),
    planType: text('plan_type'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [uniqueIndex('idx_codex_accounts_owner_label').on(t.ownerId, t.label)],
)

/**
 * Additional Grok Build accounts per user.
 *
 * Same approach as Codex accounts: no secret here. Login lives in `auth.json` under the
 * account's Sillage-assigned `GROK_HOME` (`<data>/grok-accounts/<id>`), written and refreshed
 * by Grok. The row retains the label and reported account details so listing does not require
 * launching a process.
 */
export const grokAccounts = sqliteTable(
  'grok_accounts',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    /** `grok` (subscription, grok.com login) or `apiKey` after login; NULL beforehand. */
    authMode: text('auth_mode').$type<'grok' | 'apiKey'>(),
    email: text('email'),
    /** Plan reported by Grok billing (“X Premium”, “SuperGrok”, etc.). */
    plan: text('plan'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [uniqueIndex('idx_grok_accounts_owner_label').on(t.ownerId, t.label)],
)

/**
 * Additional GitHub Copilot CLI accounts per user.
 *
 * Same approach as Grok accounts: no secret here. The sign-in lives under the account's
 * Sillage-assigned `COPILOT_HOME` (`<data>/copilot-accounts/<id>`), in its `config.json` or the
 * system keychain, written and refreshed by Copilot. The row keeps the GitHub login Copilot
 * reported so listing does not require launching a process.
 */
export const copilotAccounts = sqliteTable(
  'copilot_accounts',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    /** GitHub login Copilot signed in with; NULL until a sign-in succeeds. */
    login: text('login'),
    /** GitHub host of that login (`https://github.com`, or a data-residency host). */
    host: text('host'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [uniqueIndex('idx_copilot_accounts_owner_label').on(t.ownerId, t.label)],
)

/** Google accounts; credentials stay in their private CLI homes. */
export const antigravityAccounts = sqliteTable(
  'antigravity_accounts',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    authMode: text('auth_mode').$type<'oauth-personal' | 'oauth-business' | 'gemini-api-key' | 'agent-platform'>(),
    email: text('email'),
    plan: text('plan'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [uniqueIndex('idx_antigravity_accounts_owner_label').on(t.ownerId, t.label)],
)

/**
 * API tokens carrying machine-client identities.
 *
 * Stored like sessions: only the secret's SHA-256 hash is retained; the cleartext token exists
 * only in the creation response. Revocation keeps the row so its label remains readable when
 * auditing conversations it launched.
 */
export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    /** First characters of the secret, to identify a row without revealing it. */
    hint: text('hint').notNull(),
    label: text('label').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** JSON ApiScope[]. */
    scopes: text('scopes').notNull(),
    /** JSON string[] of project IDs; empty means “all projects it can see”. */
    projectIds: text('project_ids').notNull(),
    agent: text('agent').$type<AgentKind>().notNull(),
    /** JSON AgentConfig: default settings for tasks launched with this token. */
    config: text('config').notNull(),
    /** JSON ApiExecutionPolicy; NULL preserves the permissions of existing tokens. */
    executionPolicy: text('execution_policy'),
    /** URL called on task events; NULL if the token requests none. */
    webhookUrl: text('webhook_url'),
    /**
     * Delivery HMAC secret, in cleartext: the server must sign, so encrypting it with a key
     * beside the database would offer no protection. It grants no Sillage access, only the
     * ability to forge deliveries to the consumer's endpoint, which also requires knowing its
     * URL.
     */
    webhookSecret: text('webhook_secret'),
    createdAt: timestamp('created_at').notNull(),
    lastUsedAt: timestamp('last_used_at'),
    expiresAt: timestamp('expires_at'),
    revokedAt: timestamp('revoked_at'),
  },
  (t) => [index('idx_api_tokens_user').on(t.userId)],
)

/** Incoming MCP OAuth clients. The outgoing relay's credentials live in mcp_oauth_connections. */
export const mcpClients = sqliteTable('mcp_clients', {
  id: text('id').primaryKey(),
  issuer: text('issuer').notNull(),
  redirectUris: text('redirect_uris', { mode: 'json' }).$type<string[]>().notNull(),
  authMethod: text('auth_method').$type<'none' | 'client_secret_basic' | 'client_secret_post'>().notNull(),
  secretHash: text('secret_hash'),
  refresh: integer('refresh', { mode: 'boolean' }).notNull(),
  createdAt: timestamp('created_at').notNull(),
  authorizedAt: timestamp('authorized_at'),
})

/** One consent, one API identity across refreshes. The API row owns permissions and revocation. */
export const mcpGrants = sqliteTable('mcp_grants', {
  tokenId: text('token_id').primaryKey().references(() => apiTokens.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull().references(() => mcpClients.id),
  accessHash: text('access_hash').notNull().unique(),
  accessExpiresAt: timestamp('access_expires_at').notNull(),
}, (t) => [index('idx_mcp_grants_client').on(t.clientId)])

/** Keep spent fingerprints until the grant expires to detect refresh-token reuse. */
export const mcpRefreshTokens = sqliteTable('mcp_refresh_tokens', {
  hash: text('hash').primaryKey(),
  tokenId: text('token_id').notNull().references(() => mcpGrants.tokenId, { onDelete: 'cascade' }),
  spent: integer('spent', { mode: 'boolean' }).notNull().default(false),
}, (t) => [index('idx_mcp_refresh_grant').on(t.tokenId)])

/**
 * Settings specific to API-launched tasks: webhook override and response deadline. Separate
 * from `conversations`, which belongs to the core and should not carry machine-caller concerns.
 */
export const apiTaskOptions = sqliteTable('api_task_options', {
  conversationId: text('conversation_id')
    .primaryKey()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  webhookUrl: text('webhook_url'),
  /** 0 means “no deadline”, explicitly chosen by the caller. */
  replyDeadlineSec: integer('reply_deadline_sec').notNull(),
})

/**
 * Webhook deliveries, persisted before the first attempt.
 *
 * A service restart must not swallow the only notification a caller was waiting for: recovery
 * rereads undelivered entries and resumes the retry schedule where it left off. NULL
 * `nextAttemptAt` marks abandonment after all attempts are exhausted.
 */
export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    tokenId: text('token_id')
      .notNull()
      .references(() => apiTokens.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').notNull(),
    url: text('url').notNull(),
    type: text('type').notNull(),
    /** JSON WebhookPayload. */
    payload: text('payload').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at'),
    deliveredAt: timestamp('delivered_at'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [index('idx_webhook_deliveries_due').on(t.deliveredAt, t.nextAttemptAt)],
)

/** Keep the input until handover to the adapter. Terminal receipts retain the fingerprint for retries. */
export const messageDeliveries = sqliteTable('message_deliveries', {
  position: integer('position').primaryKey({ autoIncrement: true }),
  conversationId: text('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  clientMessageId: text('client_message_id').notNull(),
  queueId: text('queue_id').notNull().unique(),
  fingerprint: text('fingerprint').notNull(),
  state: text('state', { enum: ['queued', 'preparing', 'handing', 'steering', 'held', 'uncertain', 'done', 'discarded'] }).notNull(),
  visible: integer('visible', { mode: 'boolean' }).notNull(),
  payload: text('payload'),
}, (t) => [
  uniqueIndex('idx_message_delivery_client').on(t.conversationId, t.clientMessageId),
  index('idx_message_delivery_pending').on(t.state, t.conversationId, t.position).where(sql`${t.payload} IS NOT NULL`),
])

/**
 * Idempotency keys for task creation.
 *
 * Task creation needs a key before the conversation exists; message receipts are scoped to an existing conversation.
 *
 * The key is reserved before creation, hence nullable `conversation_id`: a concurrent request
 * must see the reservation and wait instead of launching a second turn. No reference either, so
 * the reservation can precede its conversation; a deleted conversation leaves an orphaned key
 * that cleanup eventually removes.
 */
export const apiIdempotency = sqliteTable(
  'api_idempotency',
  {
    tokenId: text('token_id')
      .notNull()
      .references(() => apiTokens.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    conversationId: text('conversation_id'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.key] })],
)

export type UserRow = typeof users.$inferSelect
export type ApiTokenRow = typeof apiTokens.$inferSelect
export type ProjectRow = typeof projects.$inferSelect
export type InstructionsRow = typeof instructions.$inferSelect
export type ConversationRow = typeof conversations.$inferSelect
export type ScheduledTaskRow = typeof scheduledTasks.$inferSelect
export type ScheduledRunRow = typeof scheduledRuns.$inferSelect
export type BenchmarkRow = typeof benchmarks.$inferSelect
export type BenchmarkRunRow = typeof benchmarkRuns.$inferSelect
export type BenchmarkPresetRow = typeof benchmarkPresets.$inferSelect
export type AutomationWebhookRow = typeof automationWebhooks.$inferSelect
export type AutomationDeliveryRow = typeof automationDeliveries.$inferSelect
export type ProjectActionRow = typeof projectActions.$inferSelect
export type ConversationReadRow = typeof conversationReads.$inferSelect
export type ConversationFavoriteRow = typeof conversationFavorites.$inferSelect
export type EventRow = typeof events.$inferSelect
export type WorktreeRow = typeof worktrees.$inferSelect
export type CardRow = typeof cards.$inferSelect
export type CardTagRow = typeof cardTags.$inferSelect
export type TopicRow = typeof topics.$inferSelect
export type CardNoteRow = typeof cardNotes.$inferSelect
export type UsageLimitResumeRow = typeof usageLimitResumes.$inferSelect
export type BoardLinkRow = typeof boardLinks.$inferSelect
export type DecisionRow = typeof decisions.$inferSelect
export type CardIssueRow = typeof cardIssues.$inferSelect
export type SessionMessageRow = typeof sessionMessages.$inferSelect
export type AgentRequestRow = typeof agentRequests.$inferSelect
export type SessionWatchRow = typeof sessionWatches.$inferSelect
export type McpServerRow = typeof mcpServers.$inferSelect
export type McpOAuthConnectionRow = typeof mcpOAuthConnections.$inferSelect
export type SkillSourceRow = typeof skillSources.$inferSelect
export type LibrarySkillRow = typeof librarySkills.$inferSelect
export type SecretRow = typeof secrets.$inferSelect
export type GitCredentialRow = typeof gitCredentials.$inferSelect
export type ClaudeAccountRow = typeof claudeAccounts.$inferSelect
export type CodexAccountRow = typeof codexAccounts.$inferSelect
export type GrokAccountRow = typeof grokAccounts.$inferSelect
export type CopilotAccountRow = typeof copilotAccounts.$inferSelect
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect

/** Shared cache per URL; subscriptions remain private in account settings. */
export const newsFeeds = sqliteTable('news_feeds', {
  url: text('url').primaryKey(),
  data: text('data').notNull(),
  checkedAt: timestamp('checked_at').notNull(),
  error: text('error'),
})

/** Disposable display projection; the immutable journal remains authoritative. */
export const threadProjections = sqliteTable('thread_projections', {
  conversationId: text('conversation_id').primaryKey().references(() => conversations.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  cursor: integer('cursor').notNull(),
  state: text('state').notNull(),
})

/** Collections live in indexed rows so rebuilding and paging never retain the whole thread. */
export const threadProjectionRows = sqliteTable('thread_projection_rows', {
  conversationId: text('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  position: integer('position').notNull(),
  entryKey: text('entry_key').notNull(),
  itemKind: text('item_kind').notNull(),
  related: text('related'),
  live: integer('live').notNull(),
  updatedSeq: integer('updated_seq').notNull(),
  bytes: integer('bytes').notNull(),
  payload: text('payload').notNull(),
}, (t) => [
  primaryKey({ columns: [t.conversationId, t.category, t.position] }),
  index('idx_thread_projection_key').on(t.conversationId, t.category, t.entryKey),
  index('idx_thread_projection_live').on(t.conversationId, t.live),
  index('idx_thread_projection_updated').on(t.conversationId, t.updatedSeq),
  index('idx_thread_projection_related').on(t.conversationId, t.related),
  index('idx_thread_projection_kind').on(t.conversationId, t.itemKind, t.position),
])

/**
 * A published snapshot of a benchmark: the rendered page and a copy of the static productions,
 * under the data directory. Frozen at publication so later runs, ratings or cleanups of the run
 * folders never change what a friend was sent.
 */
export const benchmarkShares = sqliteTable('benchmark_shares', {
  id: text('id').primaryKey(),
  benchmarkId: text('benchmark_id').notNull().references(() => benchmarks.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  createdAt: timestamp('created_at').notNull(),
  expiresAt: timestamp('expires_at'),
  revokedAt: timestamp('revoked_at'),
  /**
   * JSON BenchmarkShareOptions the link was published with, so it can be regenerated under the
   * same address once the benchmark gained variants or ratings. NULL on links published before.
   */
  options: text('options'),
  /** Last regeneration; the snapshot stays frozen between two explicit refreshes. */
  refreshedAt: timestamp('refreshed_at'),
}, (t) => [index('idx_benchmark_shares_benchmark').on(t.benchmarkId)])

export type AntigravityAccountRow = typeof antigravityAccounts.$inferSelect

/**
 * Public demo links to a dev server (card #113). The id is the preview host's label
 * (`pv-<id>.<preview domain>`): whoever has the address sees the app until it expires or is
 * revoked, and only while the owner's dev server still listens on the port.
 */
export const previewShares = sqliteTable('preview_shares', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Removed with its project; null for a personal discussion's server. */
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  port: integer('port').notNull(),
  /** What listened when the link was made, to recognize it in the list. */
  label: text('label').notNull(),
  createdAt: timestamp('created_at').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
}, (t) => [index('idx_preview_shares_user').on(t.userId)])

/**
 * How an agent presents one of its dev servers in its conversation: a title and page for the thread
 * card, or none at all for servers no human needs to open (APIs, workers), and whether the server
 * ran, so a stopped one leaves a trace. Keyed by conversation and
 * port rather than process, so the choice survives the agent restarting its server.
 */
export const previewLabels = sqliteTable('preview_labels', {
  conversationId: text('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  port: integer('port').notNull(),
  title: text('title'),
  /** Page the preview opens on, when the agent points at one (`/settings`); the root otherwise. */
  path: text('path'),
  /** Left out of the thread card; still offered in the Preview tab. */
  hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
  /**
   * When the server was first seen listening for this conversation. Rows with it outlive the
   * server, so the thread keeps a "stopped" line; dismissing the line clears it.
   */
  seenAt: timestamp('seen_at'),
  updatedAt: timestamp('updated_at').notNull(),
}, (t) => [primaryKey({ columns: [t.conversationId, t.port] })])

/** Published artifacts contain only the reviewed HTML. The journal remains the private source. */
export const conversationShares = sqliteTable('conversation_shares', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  createdAt: timestamp('created_at').notNull(),
  expiresAt: timestamp('expires_at'),
  revokedAt: timestamp('revoked_at'),
}, (t) => [index('idx_conversation_shares_conversation').on(t.conversationId)])

/**
 * Tokens consumed by one turn, one row per model: a turn also runs auxiliary models and
 * subagents on other models, each priced on its own.
 *
 * Deliberately without foreign keys, with the account, project and CLI copied in: deleting a
 * conversation or a project does not give its tokens back, and a session moved to another
 * project spent them where it was. Prices are not stored: the dashboard applies the current
 * catalog on read, so a corrected price also corrects the past.
 */
export const turnUsage = sqliteTable('turn_usage', {
  conversationId: text('conversation_id').notNull(),
  /** Journal sequence of the `turn.completed` event the row was read from. */
  seq: integer('seq').notNull(),
  /** Model identifier as the CLI names it; empty when the CLI never said. */
  model: text('model').notNull(),
  ts: timestamp('ts').notNull(),
  userId: text('user_id').notNull(),
  projectId: text('project_id'),
  agent: text('agent').$type<AgentKind>().notNull(),
  /** Input processed outside the cache, as in the journal. */
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  /** Cache writes at the default lifetime; one-hour writes are priced apart. */
  cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
  cacheWrite1hTokens: integer('cache_write_1h_tokens').notNull().default(0),
  /** API-equivalent cost announced by the CLI for this turn and model; null when it gave none. */
  reportedCostUsd: real('reported_cost_usd'),
  /** AI credits reported by Copilot. Null means no measurement, distinct from a free call. */
  aiCredits: real('ai_credits'),
}, (t) => [
  primaryKey({ columns: [t.conversationId, t.seq, t.model] }),
  index('idx_turn_usage_ts').on(t.ts),
])

export type TurnUsageRow = typeof turnUsage.$inferSelect

/** Public price lists, reduced to what pricing needs, one row per source. */
export const priceCatalogs = sqliteTable('price_catalogs', {
  source: text('source').primaryKey(),
  /** JSON: model key to prices in dollars per million tokens. */
  data: text('data').notNull(),
  etag: text('etag'),
  /** When `data` last changed, as opposed to the last time the source was asked. */
  fetchedAt: timestamp('fetched_at').notNull(),
  /** Last time the source answered, changed or not: what spaces out the checks. */
  checkedAt: timestamp('checked_at').notNull(),
})

/**
 * Browser profiles (card #215): persistent Chromium profiles that people sign in to themselves, so
 * agents can reach those sites already authenticated. Each holds one cookie jar for many sites
 * (one account per site); a second account on the same site takes a second profile.
 *
 * Exactly one of `ownerId` and `projectId` is set. A personal profile belongs to its account and
 * serves that account's sessions everywhere; a project profile belongs to the project (its owner
 * edits it, members use it). No instance-wide scope: a profile signed in to someone's accounts
 * must not reach other people's sessions.
 *
 * The profile itself lives on disk under the data directory (`browser/persistent/<id>`), never in
 * the database: Chromium owns its format. Rows cascade with their user or project; the browser
 * manager removes directories left without a row.
 */
export const browserProfiles = sqliteTable(
  'browser_profiles',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** A few words, optional, on what it is for: for people, and for agents choosing between two profiles. */
    description: text('description').notNull().default(''),
    /**
     * JSON list of hosts a person stopped following: signing in to a common site follows it by
     * itself, and must not undo their choice.
     */
    ignoredSites: text('ignored_sites').notNull().default('[]'),
    /**
     * JSON list of the other hosts its cookies looked signed in to when last read (card #234): an
     * agent learns where the profile is signed in beyond its followed sites, as a company's own
     * single sign-on, which no rule follows by itself.
     */
    signedInSites: text('signed_in_sites').notNull().default('[]'),
    /** Page a new tab opens on, and the blank tab a launch leaves when someone opens the browser. */
    homeUrl: text('home_url').notNull().default('https://www.google.com/'),
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** Last time its browser was launched. */
    lastUsedAt: timestamp('last_used_at'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [
    // Two profiles with one name in the same scope would be indistinguishable in a list.
    uniqueIndex('idx_browser_profiles_owner_name').on(t.ownerId, t.name),
    uniqueIndex('idx_browser_profiles_project_name').on(t.projectId, t.name),
  ],
)

export type BrowserProfileRow = typeof browserProfiles.$inferSelect

/**
 * The browser profile a session's agent browser acts in (card #215), chosen by the agent through
 * `use_browser_profile`. No row: the session's own throwaway browser. A table of its own rather
 * than a column on `conversations`, which is too large to rebuild in a migration; rows cascade
 * with either side.
 */
export const conversationBrowserProfiles = sqliteTable('conversation_browser_profiles', {
  conversationId: text('conversation_id').primaryKey().references(() => conversations.id, { onDelete: 'cascade' }),
  profileId: text('profile_id').notNull().references(() => browserProfiles.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').notNull(),
}, (t) => [index('idx_conversation_browser_profiles_profile').on(t.profileId)])

/**
 * Sites followed in a browser profile (card #215). The daemon visits each on its schedule from a
 * background tab of the profile's browser: a visit renews sliding sessions, and the cookies read
 * afterwards say whether the profile is still signed in and until when. Status and dates are what
 * the last visit found; a change to signed out notifies whoever owns the profile.
 */
export const browserProfileSites = sqliteTable(
  'browser_profile_sites',
  {
    id: text('id').primaryKey(),
    profileId: text('profile_id').notNull().references(() => browserProfiles.id, { onDelete: 'cascade' }),
    /** Host followed, without `www.`: its cookies and its subdomains' count. */
    domain: text('domain').notNull(),
    /** Page visited: the site's home unless changed. */
    url: text('url').notNull(),
    /** Cookie whose presence means signed in: detected at a visit, or chosen. */
    sessionCookie: text('session_cookie'),
    /**
     * Chosen by a person rather than detected. A detected cookie of a common site is detected again
     * at every visit, so a wrong guess (a cookie every visitor gets) never sticks.
     */
    sessionCookieChosen: integer('session_cookie_chosen', { mode: 'boolean' }).notNull().default(false),
    /** Hours between automatic visits; 0 for checks on demand only. */
    intervalHours: integer('interval_hours').notNull().default(24),
    status: text('status').$type<BrowserSiteStatus>().notNull().default('unknown'),
    /** Why, in English: an error, the page a check stopped on. */
    statusDetail: text('status_detail'),
    /** Session cookie expiry as of the last visit; null when unknown or session-only. */
    expiresAt: timestamp('expires_at'),
    sessionOnly: integer('session_only', { mode: 'boolean' }).notNull().default(false),
    lastRefreshAt: timestamp('last_refresh_at'),
    lastSignedInAt: timestamp('last_signed_in_at'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  // A site is followed once per profile: one account per site.
  (t) => [uniqueIndex('idx_browser_profile_sites_domain').on(t.profileId, t.domain)],
)

export type BrowserProfileSiteRow = typeof browserProfileSites.$inferSelect

/**
 * Pages opened in a browser profile by the people using it (agents' own tabs excluded), for the
 * address bar's suggestions. One row per address, its visits counted; pruned to the most recent
 * entries, and emptied on request or with the profile.
 */
export const browserProfileHistory = sqliteTable(
  'browser_profile_history',
  {
    id: text('id').primaryKey(),
    profileId: text('profile_id').notNull().references(() => browserProfiles.id, { onDelete: 'cascade' }),
    /** Without its fragment. */
    url: text('url').notNull(),
    /** Lowercase, `www.` kept: what suggestions match typed text against. */
    host: text('host').notNull(),
    title: text('title').notNull().default(''),
    visitCount: integer('visit_count').notNull().default(1),
    lastVisitAt: timestamp('last_visit_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_browser_profile_history_url').on(t.profileId, t.url),
    index('idx_browser_profile_history_recent').on(t.profileId, t.lastVisitAt),
  ],
)

export type BrowserProfileHistoryRow = typeof browserProfileHistory.$inferSelect

/** Absent until the owner changes a default. Automatic discovery never edits project settings. */
export const pullRequestPolicies = sqliteTable('pull_request_policies', {
  projectId: text('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  settings: text('settings', { mode: 'json' }).$type<PullRequestSettings>().notNull(),
})

/** One responsible conversation per PR. A paused watch keeps its claim until explicitly stopped. */
export const pullRequestWatches = sqliteTable(
  'pull_request_watches',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    repo: text('repo').notNull(),
    number: integer('number').notNull(),
    automatic: integer('automatic', { mode: 'boolean' }).notNull(),
    state: text('state').$type<PullRequestWatchState>().notNull(),
    issue: text('issue').$type<PullRequestWatchIssue>(),
    createdAt: integer('created_at').notNull(),
    checkedAt: integer('checked_at'),
    nextCheckAt: integer('next_check_at').notNull(),
    // A user may pause or stop a watch while a GitHub read is in flight.
    revision: integer('revision').notNull().default(0),
    progress: text('progress').notNull(),
    history: text('history', { mode: 'json' }).$type<PullRequestHistoryItem[]>().notNull(),
  },
  (t) => [
    uniqueIndex('pr_watch_active').on(t.projectId, t.repo, t.number).where(sql`${t.state} in ('active', 'paused')`),
    index('pr_watch_due').on(t.state, t.nextCheckAt),
    index('pr_watch_user').on(t.userId, t.createdAt),
    index('pr_watch_conversation').on(t.conversationId),
  ],
)
export type PullRequestWatchRow = typeof pullRequestWatches.$inferSelect

/** Guided reviews (card 361). The two trees are pinned by refs under the conversation's checkpoints, so they go with it. */
export const reviewGuides = sqliteTable(
  'review_guides',
  {
    id: text('id').primaryKey(),
    /** The conversation whose changes are reviewed, and which receives the remarks. Null for a pull request. */
    conversationId: text('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
    /** For a pull request only: the account reading it, alone to see the guide, and the project whose clone holds the commits. */
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** The reading session. No reference: the row is written first, so the session starts knowing its role. */
    writerId: text('writer_id').notNull(),
    target: text('target', { mode: 'json' }).$type<ReviewTarget>().notNull(),
    branch: text('branch'),
    base: text('base'),
    head: text('head'),
    agent: text('agent').$type<AgentKind>().notNull(),
    model: text('model').notNull(),
    state: text('state').$type<ReviewGuideState>().notNull(),
    error: text('error'),
    beforeTree: text('before_tree').notNull(),
    afterTree: text('after_tree').notNull(),
    files: text('files', { mode: 'json' }).$type<CheckpointFile[]>().notNull(),
    steps: text('steps', { mode: 'json' }).$type<ReviewStep[]>().notNull(),
    read: text('read', { mode: 'json' }).$type<number[]>().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('review_guides_conversation').on(t.conversationId, t.createdAt), index('review_guides_user').on(t.userId, t.createdAt), uniqueIndex('review_guides_writer').on(t.writerId)],
)
export type ReviewGuideRow = typeof reviewGuides.$inferSelect

/**
 * Agents an administrator added (docs/ACP-AGENTS.md). Their only writer is `AcpAgents`.
 *
 * Conversations, tokens and schedules name an agent by its key without a foreign key: a removed one
 * keeps its row, emptied of what launched it, and an imported or restored database must open
 * without it. Each JSON column is parsed row by row, so an unreadable one spoils its agent only.
 */
export const acpAgents = sqliteTable('acp_agents', {
  /** Value of `agent` everywhere else. Never changes and is never given to another agent. */
  key: text('key').$type<AcpAgentKey>().primaryKey(),
  name: text('name').notNull(),
  source: text('source', { enum: ['command', 'registry'] }).notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  /** JSON `AcpLaunch`; '{}' once removed. */
  launch: text('launch').notNull(),
  /** JSON `AcpInstall`; registry agents only. */
  install: text('install'),
  /** JSON `AcpHandshake` and its sign-in forms; null until the first check. */
  handshake: text('handshake'),
  /** JSON `AcpFailure`. */
  failure: text('failure'),
  vendor: text('vendor'),
  description: text('description'),
  website: text('website'),
  /** JSON `AgentMark`; null shows initials. */
  mark: text('mark'),
  /** Raised by any change of what is launched; a handshake of another revision is stale. */
  revision: integer('revision').notNull().default(1),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
  removedAt: timestamp('removed_at'),
})
export type AcpAgentRow = typeof acpAgents.$inferSelect

// An invitation becomes an incoming grant when claimed. Only its digest lives on the host.
export const machineGrants = sqliteTable('machine_grants', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Only an explicit null includes future projects and personal discussions.
  // Removing a selected project must never broaden the remaining list.
  projectIds: text('project_ids', { mode: 'json' }).$type<string[]>(),
  label: text('label').notNull(),
  local: integer('local', { mode: 'boolean' }).notNull(),
  writable: integer('writable', { mode: 'boolean' }).notNull().default(false),
  files: integer('files', { mode: 'boolean' }).notNull().default(false),
  access: text('access', { mode: 'json' }).$type<MachineAccess>().notNull().default([]),
  accessVersion: integer('access_version').notNull().default(0),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at'),
})

// Each outgoing link is personal. Its credential never enters the shared MCP secret store.
export const machineLinks = sqliteTable('machine_links', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  origin: text('origin').notNull(),
  name: text('name').notNull(),
  writable: integer('writable', { mode: 'boolean' }).notNull(),
  files: integer('files', { mode: 'boolean' }).notNull().default(false),
  access: text('access', { mode: 'json' }).$type<MachineAccess>().notNull().default([]),
  accessVersion: integer('access_version').notNull().default(0),
  project: text('project'),
  projectCount: integer('project_count'),
  // Null follows the default selection. An empty list deliberately keeps none.
  pins: text('pins', { mode: 'json' }).$type<string[]>(),
  ciphertext: text('ciphertext').notNull(),
  iv: text('iv').notNull(),
  authTag: text('auth_tag').notNull(),
})
