# Understand token consumption and cost

> See the tokens and API-equivalent cost of your agents by period, CLI, model, project, Sillage account and session, and what a single session used.

- Where: **Monitoring › Consumption** (address in Sillage `/consumption`)
- Where: **Customize the status line**
- Who: Anyone sees the consumption page, which covers the whole instance. Only an administrator refreshes the price list.
- Editions: Desktop and Server

Agents run on subscriptions or API keys, and neither tells you much about what a piece of work consumed. Sillage records the tokens of every completed turn and prices them at public API list prices, so you can see where the usage goes: which agent, model, project, Sillage account or session.

> [!NOTE]
> The cost is an equivalent, not an invoice. It applies the standard public price of each model to the tokens it processed, whether you pay by subscription or by key. On a subscription, nothing here is billed: it is what the same work would cost through the API.

## Open the consumption page

Open **Monitoring** in the rail (in its **More** menu unless you keep it in view) and choose the **Consumption** tab, or use the command palette. The page shows the whole instance, for every account: it answers "what does this machine consume", and it names projects without opening them. Desktop has one account, so it shows only your own use.

Choose the **Period** at the top: **7 days**, **30 days** (the default), **90 days**, **12 months** or **All time**. The choice is kept in the address, so you can bookmark or share it.

## Read the figures

Four tiles open the page:

- **API-equivalent cost**: the total at public list prices.
- **Tokens processed**: everything processed, with the share read from the cache.
- **Tokens generated**: what the models wrote, against the fresh input.
- **Sessions**: the number of sessions, with the average cost.

A chart below shows the period **Per day**, or **Per month** when it spans more than about three months, one colour per CLI. Switch its **Measure** between **Cost** and **Tokens**. The arrow keys move from bar to bar, and the tables below hold the same figures.

If Copilot reported AI credits during the period, select **AI credits**. The first figure, chart and last column now show the credits Copilot reported for model calls and sub-agents. The session ranking follows credits too. A dash means no amount was reported, while zero means Copilot reported a free call. The other figures still cover all agents. This view does not change your spending limits.

Under the chart, one table at a time, chosen by the **Breakdown** tabs:

| Tab | Rows |
| --- | --- |
| **CLI** | One per agent CLI |
| **Model** | One per model, with its price per million tokens of input and output |
| **Project** | One per project, linked to it, plus the work outside any project |
| **Account** | One per Sillage account (not per agent account), shown only when more than one account consumed during the period |
| **Session** | The costliest sessions of the period, linked to their conversation |

Each row gives **Input**, **Output**, **Cache read**, **Cache write** and the cost, with a bar showing its share of the costliest row. The figures include the auxiliary models and sub-agents that the CLIs report.

Good to know:

- Cache reads and writes are priced at their own rates, and today's price applies to past tokens, so a price correction also corrects the past.
- The calculation leaves out long-context tiers, priority processing and per-request tools such as web search. **How this is computed** at the foot of the page spells it out.
- A model without a public price keeps its tokens counted but shows no cost, and a notice names it (**No public price**).
- The [agents an administrator added](added-agents.md) do not report their tokens. The **CLI** tab names those that worked, with **Tokens not reported**, and no figure counts them.
- Right after an update, past sessions may still be read, and the figures grow for a moment.
- Prices come from public lists (LiteLLM and models.dev) and a copy shipped with Sillage as a fallback. The page says which one is in use and when it was last checked. An administrator can click **Update prices**.

## See what a session cost

Hover a session in the navigation column to open its details. On a touch screen, hold a finger on the session and choose **Details**. The details show:

- ****Cost****: the API-equivalent cost at public list prices. Hover the figure for the input, output and cached tokens.
- ****Tools****: the number of tool calls, with how many failed, and ****Most used tools**** ranked below.
- ****Turns****: how many turns the session had.
- The context window gauge, the worktree state and the linked card, if any.
- The model, the account the session runs on, and the size of its history.

The cost is priced exactly as on the consumption page. The session list can also show cost, tokens, context and turns on each row: pick the **Usage** or **Complete** preset in **Settings › Appearance**, see [appearance-and-preferences](appearance-and-preferences.md).

## Show the cost in the status line

Inside a conversation, the status line can show the session's cost. Click **Customize the status line**, turn on **API-equivalent cost**, and drag it where you want it. **Session tokens** (on by default) and **Last turn tokens** sit beside it. The cost item hides itself when it is zero. See [composer-and-status-line](composer-and-status-line.md).

For subscription quotas rather than cost, see [usage-limits](usage-limits.md).
