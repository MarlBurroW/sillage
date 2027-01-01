---
title: Understand token consumption and cost
nav: Consumption
summary: See the tokens and API-equivalent cost of your agents by period, CLI, model, project, Sillage account and session, and what a single session used.
who: Anyone sees the consumption page, which covers the whole instance. Only an administrator refreshes the price list.
editions: [desktop, server]
where: ["{{ui:supervision.title > consumption.title}} | /consumption", "{{ui:statusBar.configure}}"]
keywords: [spent, spending, tokens, cost, price, spend, usage, cache, dollars, budget, api price, expensive, hover, details, input, output]
features: [consumption, session-details]
related: [usage-limits, agent-accounts, composer-and-status-line, find-your-work, appearance-and-preferences]
---

Agents run on subscriptions or API keys, and neither tells you much about what a piece of work consumed. Sillage records the tokens of every completed turn and prices them at public API list prices, so you can see where the usage goes: which agent, model, project, Sillage account or session.

> [!NOTE]
> The cost is an equivalent, not an invoice. It applies the standard public price of each model to the tokens it processed, whether you pay by subscription or by key. On a subscription, nothing here is billed: it is what the same work would cost through the API.

## Open the consumption page

Open {{ui:supervision.title}} in the rail (in its {{ui:toolbar.more}} menu unless you keep it in view) and choose the {{ui:consumption.title}} tab, or use the command palette. The page shows the whole instance, for every account: it answers "what does this machine consume", and it names projects without opening them. Desktop has one account, so it shows only your own use.

Choose the {{ui:consumption.period.label}} at the top: {{ui:consumption.period.7d}}, {{ui:consumption.period.30d}} (the default), {{ui:consumption.period.90d}}, {{ui:consumption.period.12m}} or {{ui:consumption.period.all}}. The choice is kept in the address, so you can bookmark or share it.

## Read the figures

Four tiles open the page:

- {{ui:consumption.tile.cost}}: the total at public list prices.
- {{ui:consumption.tile.tokens}}: everything processed, with the share read from the cache.
- {{ui:consumption.tile.output}}: what the models wrote, against the fresh input.
- {{ui:consumption.tile.sessions}}: the number of sessions, with the average cost.

A chart below shows the period {{ui:consumption.chart.byDay}}, or {{ui:consumption.chart.byMonth}} when it spans more than about three months, one colour per CLI. Switch its {{ui:consumption.metric.label}} between {{ui:consumption.metric.cost}} and {{ui:consumption.metric.tokens}}. The arrow keys move from bar to bar, and the tables below hold the same figures.

If Copilot reported AI credits during the period, select {{ui:consumption.metric.credits}}. The first figure, chart and last column now show the credits Copilot reported for model calls and sub-agents. The session ranking follows credits too. A dash means no amount was reported, while zero means Copilot reported a free call. The other figures still cover all agents. This view does not change your spending limits.

Under the chart, one table at a time, chosen by the {{ui:consumption.by.label}} tabs:

| Tab | Rows |
| --- | --- |
| {{ui:consumption.by.agents}} | One per agent CLI |
| {{ui:consumption.by.models}} | One per model, with its price per million tokens of input and output |
| {{ui:consumption.by.projects}} | One per project, linked to it, plus the work outside any project |
| {{ui:consumption.by.accounts}} | One per Sillage account (not per agent account), shown only when more than one account consumed during the period |
| {{ui:consumption.by.conversations}} | The costliest sessions of the period, linked to their conversation |

Each row gives {{ui:consumption.col.input}}, {{ui:consumption.col.output}}, {{ui:consumption.col.cacheRead}}, {{ui:consumption.col.cacheWrite}} and the cost, with a bar showing its share of the costliest row. The figures include the auxiliary models and sub-agents that the CLIs report.

Good to know:

- Cache reads and writes are priced at their own rates, and today's price applies to past tokens, so a price correction also corrects the past.
- The calculation leaves out long-context tiers, priority processing and per-request tools such as web search. {{ui:consumption.method.title}} at the foot of the page spells it out.
- A model without a public price keeps its tokens counted but shows no cost, and a notice names it ({{ui:consumption.model.unpriced}}).
- The [agents an administrator added](added-agents.md) do not report their tokens. The {{ui:consumption.by.agents}} tab names those that worked, with {{ui:acp.consumption.notReported}}, and no figure counts them.
- Right after an update, past sessions may still be read, and the figures grow for a moment.
- Prices come from public lists (LiteLLM and models.dev) and a copy shipped with Sillage as a fallback. The page says which one is in use and when it was last checked. An administrator can click {{ui:consumption.prices.refresh}}.

## See what a session cost

Hover a session in the navigation column to open its details. On a touch screen, hold a finger on the session and choose {{ui:shell.conversation.details}}. The details show:

- **{{ui:shell.preview.cost}}**: the API-equivalent cost at public list prices. Hover the figure for the input, output and cached tokens.
- **{{ui:shell.preview.tools}}**: the number of tool calls, with how many failed, and **{{ui:shell.preview.toolsUsed}}** ranked below.
- **{{ui:shell.preview.turns}}**: how many turns the session had.
- The context window gauge, the worktree state and the linked card, if any.
- The model, the account the session runs on, and the size of its history.

The cost is priced exactly as on the consumption page. The session list can also show cost, tokens, context and turns on each row: pick the {{ui:sessionRows.usage}} or {{ui:sessionRows.complete}} preset in {{ui:settings.title > settings.section.appearance}}, see [appearance-and-preferences](appearance-and-preferences.md).

## Show the cost in the status line

Inside a conversation, the status line can show the session's cost. Click {{ui:statusBar.configure}}, turn on {{ui:statusBar.item.cost.name}}, and drag it where you want it. {{ui:statusBar.item.tokens.name}} (on by default) and {{ui:statusBar.item.lastTurn.name}} sit beside it. The cost item hides itself when it is zero. See [composer-and-status-line](composer-and-status-line.md).

For subscription quotas rather than cost, see [usage-limits](usage-limits.md).
