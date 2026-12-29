---
title: Manage accounts and who can change what
nav: Accounts and permissions
summary: Create accounts on a Server instance, understand the administrator role and the global, project and personal scopes, and share a project with other accounts.
who: Creating accounts, changing roles and global settings, an administrator. A project's configuration, its owner. Personal preferences, each account. Members of a shared project read its configuration and work in it.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.accounts}} | /settings/comptes", "{{ui:settings.title > settings.section.account}} | /settings/compte", "{{ui:project.settings.title > project.section.general}} | /p/:project?section=general"]
keywords: [who can see my projects, project access, users, admin, administrator, member, role, password, sharing, shared project, private, owner, permissions, sign in, login]
features: []
related: [projects, desktop-or-server, remote-access, instructions-and-memory, mcp-servers, secrets-and-git, export-and-share]
---

On Server, several people can use one Sillage instance, each with their own account. Administrators run the instance, project owners run their projects, and everyone runs their own preferences. This page says who can do what, how to add people and how to share a project.

> [!NOTE]
> An account opens access to the instance, not isolation from other accounts. All agents and terminals run under the same system user on the host and share the same CLI credentials. Sillage's permissions prevent accidents and say who decides; they are not a security boundary between people you do not trust.

## Server and Desktop

Server is a service on a host you control, with as many accounts as you create. The first account, created by the first run when the instance starts, is an administrator. There is no open sign-up.

Desktop is for one person. It has a single account, an administrator, opened by the launcher: no password, no sign-in page, no account list, and no sharing of projects. Everything on this page about creating accounts and sharing applies to Server only. See [desktop-or-server](desktop-or-server.md).

## Who may change what

Sillage applies one rule to everything that has a scope:

| Scope | Belongs to | Examples |
| --- | --- | --- |
| Global: the whole instance | Administrators | Accounts, voice providers and models, archiving and storage, agent tools, secrets, OpenCode providers, [added agents](added-agents.md), the session limit, global instructions, global MCP servers and skills, installing and updating the agent CLIs and renewing their host sign-in |
| Project | The project's owner, administrator or not | The project's name, folder, visibility and defaults, its instructions, memory, skills, MCP servers and browser profiles, its worktrees settings |
| Personal | Each account | Appearance, language, time zone, voice, notifications, sounds, defaults for new conversations, personal instructions, extra agent accounts, git credentials, the status line |

Members of a shared project read its configuration and work in it: they start sessions, use the board, run actions, open terminals and files, use worktrees and scheduled tasks. They do not change the project's settings. An administrator has no special right in a project they do not own, and cannot even see another account's private project.

Settings sections that only administrators can use, such as storage or accounts, are not listed for other accounts. Global pages that everyone can read, such as MCP servers, skills and the global instructions, show other accounts a read-only view.

## Create an account

1. Open {{ui:settings.title > settings.section.accounts}}.
2. Click {{ui:users.create.open}}.
3. Fill in the {{ui:users.username.label}}, the {{ui:users.displayName.label}} and the {{ui:users.password.label}}. The username is what people sign in with: letters, digits, dot, dash and underscore, up to 64 characters. The password takes at least 8 characters.
4. Choose the {{ui:users.role.label}}: {{ui:users.role.member.label}} (access to shared projects) or {{ui:users.role.admin.label}}.
5. Click {{ui:users.create.action}} and give the person their username and password.

On first sign-in, the person goes through their own first run. It opens on {{ui:onboarding.step.account.member}}, where they can replace the temporary password with their own.

## Edit, promote or delete an account

The list {{ui:users.existing.title}} shows each account's role, how many projects, conversations and open sessions it has. On a computer, the actions are in the menu at the end of its line.

- {{ui:users.edit.open}} changes the display name, the username or sets a new password. A new password closes all the account's sessions.
- The same menu gives or removes the administrator role ({{ui:users.role.promote}} and {{ui:users.role.remove}} on a phone). You cannot remove your own role, and the last administrator cannot lose theirs: remove it from another administrator account.
- {{ui:users.delete.action}} removes an account. While the account still owns projects or conversations, Sillage says what they are instead, and you cannot delete yourself.

## Change your own profile and password

Open {{ui:settings.title > settings.section.account}}. Change the display name or the username, or the password: enter the current one first. Your other devices are signed out when you change your password; the one you are on stays signed in. Your display name and username are what other accounts see of you.

## Share a project

A project is {{ui:project.visibility.private}} (visible to you only) or {{ui:project.visibility.shared}} (visible to every account on the instance). Sharing is all-or-nothing: there is no per-person list.

1. Choose the {{ui:project.settings.visibility}} when you create the project, or later open {{ui:project.settings.title > project.section.general}} on the project's page.
2. Set it to {{ui:project.visibility.shared}} and save.

A shared project shows a shared icon in the navigation. Other accounts then see it, its board, its files and its conversations, and can start their own sessions in it. They see its settings read-only, with a notice naming the owner. Each account writes only in its own conversations: other people's conversations in the project can be read, not written to. The owner stays the one who changes the project's configuration.

Switch the project back to {{ui:project.visibility.private}} to hide it again. To hand someone a single conversation or a read-only link rather than a project, see [export-and-share](export-and-share.md).

## Where each account's work lives

Sessions, extra agent accounts, git credentials and preferences follow the account that created them. Another account, even an administrator, cannot pick someone's extra agent accounts or use their credentials: see [agent-accounts](agent-accounts.md) and [secrets-and-git](secrets-and-git.md). Consumption figures, by contrast, cover the whole instance for every account: see [consumption](consumption.md).
