---
title: Make sessions work together
nav: Sessions working together
summary: Let one session message another, wait for it to finish, delegate work to a new session, and reach your other projects.
who: Anyone working in a project. The switch that lets a project's agents act on your other projects, and the project's tool families, are set by the project owner; the instance defaults, by an administrator. Only a conversation's owner delivers or discards a message held for it.
editions: [desktop, server]
where: ["{{ui:project.settings.title > project.section.agents > agentTools.project.title}} | /p/:project?section=agents", "{{ui:settings.title > settings.section.agentTools}} | /settings/outils-agents"]
keywords: [multiple agents, multi-agent, delegate, message, wake, notify, orchestrate, parallel, sub-session, start_session, cross-project]
features: [coordination, cross-projects]
related: [agent-tools, worktrees, board, topics, find-your-work, scheduled-tasks]
---

Sessions in a project can talk to each other. An agent can message another session, ask to be
resumed when another one finishes, or start a new session for a piece of work. You do not set any of
this up: you ask an agent in plain words ("hand the tests to a Codex session", "wait for the other
session before you merge"), and it uses the tools Sillage gives it. Everything stays visible and
resumable like any session you started yourself.

## What agents can do

- **Message another session.** An agent writes to a session of the same project by its identifier.
  Sillage delivers it within seconds: into the running turn if the session is working, by resuming it
  otherwise. The reply comes back the same way. It is meant for coordination that cannot wait for you:
  warning before editing shared files, asking for a branch or a worktree to be released, announcing
  that a dependency is ready.
- **Notify every working session.** For something that affects all of them (restarting a shared dev
  server, rebasing a shared tree), an agent can broadcast to the other sessions of the project that
  are working right now. Idle sessions are not resumed and nobody replies.
- **Be told when a session finishes.** An agent that depends on another session's work asks to be
  notified, then ends its turn instead of polling. When the other session has nothing left running,
  Sillage resumes the first one with that session's state and last message. The watch expires after
  24 hours.
- **Delegate to a new session.** An agent can start a conversation in the project with its own CLI,
  model and effort, an optional worktree and an optional card to attach. The new session has no
  memory of the thread that started it, so the agent writes a self-contained brief. It starts with the
  project's default settings for that CLI, permissions included.
- **Move itself to another project.** When you realise a session started in the wrong project, ask
  it to move: it keeps its history and continues in the destination after the current turn.

For helpers that serve only the current task, agents use their own CLI's sub-agents instead; a
started session is for work you want to see, follow and resume.

## What you see

A session started by an agent appears in the session list like any other, under the project (and
the topic or card it was given). Its first message is marked {{ui:message.peer.launch}}, with a link
back to the session that wrote the brief.

In the recipient's thread, a message from another session is marked {{ui:message.peer.from}}, an
announcement {{ui:message.peer.broadcast}}, and a completion notice {{ui:message.peer.done}}. A
message waiting behind a running turn shows in the queue with the sender's title. While a session
waits for your answer (a permission, a question, a plan), messages from other sessions wait too:
they join its turn as soon as you have answered.

Sillage stops runaway conversations. A message that would wake an idle session is held when it
answers a chain of six or more replies, or when other sessions have already woken that session six
times in the last hour. Messages to a working session and completion notices are not held, and
undelivered messages expire after 24 hours. A held message shows in the recipient's thread with its
reason, and the conversation's owner chooses {{ui:sessionMessage.release}} or
{{ui:sessionMessage.discard}}.

## Turn the tools on or off

The coordination tools belong to a family of tools that can be switched off, see
[agent tools](agent-tools.md): an administrator sets the default under
{{ui:settings.title > settings.section.agentTools}}, and the project owner chooses for the project in
{{ui:project.settings.title > project.section.agents > agentTools.project.title}}, under the family
{{ui:agentTools.family.coordination}}. Changes apply the next time a session starts its CLI.

## Work across your other projects

By default an agent sees only its own project. A project's owner can open it to the owner's other
projects:

1. Open {{ui:project.settings.title > project.section.agents}}.
2. In the {{ui:agentTools.project.title}} card, under {{ui:agentTools.group.scope}}, turn on
   {{ui:project.settings.crossProjects}}.

The project's agents can then work in your other projects by name: search their history, read and
update their cards, run their actions, manage their worktrees and schedules, read their instructions
and memory, and list, start and message sessions there. Each session acts with the rights of its own
account: it reaches only projects that account owns or that are shared with it, and each project's
own tool switches still apply there. The session itself keeps its home project's instructions,
skills and servers. A recipient is told which project a message comes from.
The switch is off by default, and an agent asked about another project while it is off tells you the
setting exists. It suits a project that tracks or coordinates the others, such as timesheets, where the
work log tool adds up time per day and project.
