---
title: Compare agents and models on the same prompt
nav: Benchmarks
summary: Run one prompt across agents, models and effort levels, compare measurements and outputs side by side, follow up and comment on runs, then share the result or present it as a slideshow.
who: Each account runs and sees its own benchmarks, and its own presets. Public links need a public address, so they exist on Server only; the archive download and the slideshow work in both editions.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > toolbar.more > benchmark.title}} | /benchmarks", "{{ui:benchmark.new}} | /benchmarks/new"]
keywords: [evaluation, comparison, models, effort, experiment, lineup, preset, median, rating, blind, slideshow, podium, csv, json, rerun, variants]
features: [benchmarks, benchmark-outputs, benchmark-follow-ups, benchmark-sharing, benchmark-slideshow]
related: [switch-agents, consumption, connect-agents, agent-accounts, export-and-share]
---

A benchmark gives the same prompt to several configurations, a CLI with a model and an effort
level, and measures each one the same way: time, tokens, cost, tool calls, and a pass or fail from
a check script if you provide one. It answers "which model does this job best, how fast, at what
cost" with your own task rather than a public leaderboard.

Each run opens a fresh session in its own empty folder with the prompt and a short note saying
that this folder is what gets collected: no personal memory, no instructions, no Sillage tools, so
no variant learns from another. Costs multiply: variants times runs per variant.

## Launch a benchmark

1. Choose {{ui:benchmark.title}} in the rail (in its {{ui:toolbar.more}} menu unless you keep it in
   view). The page lists your benchmarks and finds them by name, prompt or variant.
   Click {{ui:benchmark.new}}.
2. Give it a {{ui:benchmark.form.name}} and write the {{ui:benchmark.form.prompt}}: the same request
   every variant receives. Say what to produce and where.
3. Optionally add {{ui:benchmark.form.inputs}}: files every run receives with the prompt, as
   attachments of its first message. Pictures, such as a reference image, show under the prompt
   on the benchmark's page.
4. Under {{ui:benchmark.form.variants}}, add one variant per configuration to compare: the CLI, the
   model and the effort. Click a variant to set or name it. Vary one thing at a time to read the
   result.
   {{ui:benchmark.lineup.addModels}} adds several models at once, and {{ui:benchmark.preset.menu}}
   loads or saves a lineup. Drag variants to order them, or sort them by price, effort or CLI. A
   launch takes up to 12 variants, a benchmark holds up to 24.
5. Set {{ui:benchmark.form.repetitions}} (up to 5: several runs expose the spread, the table
   shows their median), {{ui:benchmark.form.concurrency}} and the
   {{ui:schedule.form.maxDuration}}, after which a run still working is stopped and measured as is.
6. Optionally add a {{ui:benchmark.form.check}}. Once a run settles, the script runs in its folder:
   exit code 0 means it passed, anything else that it failed. The final answer is in the file named
   by `SILLAGE_RESPONSE_FILE`.
7. Click {{ui:benchmark.form.launch}}.

You can leave the form to read a session or another benchmark: what you wrote is there when you come
back, until you reload Sillage. On a computer, {{ui:benchmark.form.startOver}} empties it.

> [!NOTE]
> Runs are unattended. A permission mode that asks blocks the run until you answer in its
> conversation, and Activity shows it meanwhile. The clock stops during that wait: it shows in its
> own column ({{ui:benchmark.metric.waiting}}) and counts neither in the duration nor towards the
> maximum duration. Some safety checks ask a person even in a mode that never asks, such as Claude
> before a removal it finds risky: the request's info icon gives the CLI's reason.
>
> A run ends when its agent is done. A server it left running in the background keeps it open: on
> Linux, Sillage stops a Claude run's idle servers after a minute. Otherwise the run ends at the
> maximum duration, and keeps the result of its finished turn.

{{ui:benchmark.cancel}} stops a benchmark that is running. {{ui:benchmark.delete}} removes it with
its runs, conversations and measurements; the runs' folders stay in the discussion folders.
Lineups can be saved as presets that keep the variants, their names, the run settings and the
comparisons, and optionally the prompt and the check script.

## Read the results

On a computer, the arrow at the start of the bar goes back: from a benchmark to the list, and from the
session of a run to its benchmark.

On a computer, the benchmark's page opens on {{ui:benchmark.tab.compare}} as soon as one run is
over. Its tabs:

- {{ui:benchmark.tab.measures}}: a table with, for each variant, the median over its successful
  runs of {{ui:benchmark.metric.duration}}, {{ui:benchmark.metric.firstText}}, tokens in and out,
  cache reads and writes, {{ui:benchmark.metric.cost}}, tool calls, tool errors and characters, and
  the check's pass rate. A dash means the CLI reported nothing, not zero. Cost is the API
  equivalent from public prices: on a subscription it is not a charge. Sort by any measure.
- {{ui:benchmark.tab.chart}}: one chart per measure, with every variant: bars for the median, dots
  for the individual runs. On a phone, one measure at a time.
- {{ui:benchmark.tab.past}}, which appears after {{ui:benchmark.rerun}}: the earlier runs of the same benchmark.
  {{ui:benchmark.rerun}} launches the benchmark again as it was, same prompt, files, script and
  variants, so you can see how a new CLI release changes the result.
- {{ui:benchmark.tab.compare}}, once there are two variants or more: pick two to four variants and
  compare them measure by measure against a baseline, with the winner of each measure. The keys
  above the columns add or remove a variant, and a column's menu makes it the baseline.
  {{ui:benchmark.compare.save}} keeps a comparison with the benchmark: the shared page features it
  and the slideshow gives it a slide. A benchmark keeps up to 8.

In {{ui:toolbar.more}}, {{ui:benchmark.export.csv}} and {{ui:benchmark.export.json}} download the
results. {{ui:benchmark.page.addVariant}} adds a variant to a benchmark that
exists, for a model that came out since: its runs are marked with the date they were added, since
they may have run on another CLI release. {{ui:benchmark.page.newFrom}} starts a new benchmark from
this one.

{{ui:benchmark.brief}} recalls what was asked and how the benchmark runs (on a phone, at the top of
{{ui:benchmark.tab.measures}}). From there, {{ui:benchmark.page.variants}} reorders, renames or removes variants, and {{ui:benchmark.settings.action}} changes the runs per
variant, the parallel runs and the maximum duration: more runs per variant queue new ones, even on a
finished benchmark.

## Compare the outputs

Under {{ui:benchmark.tab.outputs}}, the files each run produced, and its final answer, sit side by
side even when agents choose different filenames. Web pages open live, and images, video, audio,
PDF and text are shown by type. You choose the arrangement
({{ui:benchmark.outputs.mode.grid}} or {{ui:benchmark.outputs.mode.focus}}), what each card shows
({{ui:benchmark.outputs.show.outputs}} or {{ui:benchmark.outputs.show.responses}}), the width pages
are rendered at, the number of cards per row and their height. {{ui:benchmark.outputs.expand}}
opens one full screen.

## Rate, comment and follow up

- On a run's card under {{ui:benchmark.tab.outputs}}, give it a star rating and write
  {{ui:benchmark.rating.note}}. A comment needs no rating and stays private unless you include it
  when sharing.
- {{ui:benchmark.blind.start}} shuffles the variants, names them by letter and hides the measures
  until you click {{ui:benchmark.blind.reveal}}, so ratings are not biased by the model's name.
- {{ui:benchmark.followUp.action}} sends the correction you would give the agent ("the button
  does nothing: fix it") to the finished runs you tick. It continues the same session. Its time,
  tokens, cost and tools add to the first attempt's, the check runs again, and the result is
  marked as needing a follow-up, with your text, in the app and on shared pages. Star ratings of
  those runs are cleared, because they judged the result before the correction; your comments stay.

## Share a benchmark

1. Open {{ui:benchmark.share.action}} on the benchmark.
2. Give the page a {{ui:benchmark.share.title}}, an {{ui:benchmark.share.note}}, and choose what
   readers see: the prompt with its files (pictures under it and on the slideshow's task slide),
   the final answers, the measurements, your ratings, your comments, the
   chart, the featured comparisons. {{ui:benchmark.share.option.blind}} shuffles the variants
   behind letters and adds a reveal button: a game, not a secret, the names are in the page.
3. Check what each run will show. A production goes live when it is made of plain files: HTML,
   CSS, scripts, images. One that needs a build step or a running server cannot work outside the
   machine: only its files or its answer are shown.
4. Click {{ui:benchmark.share.archive}}, a portable archive: open `index.html`, or put the folder on
   any static host. It works with no public address.
5. On Server with a public address set for the instance, {{ui:benchmark.share.publish}} makes a
   link anyone can open without an account, with an expiry you choose.
   The public links tab lists them: {{ui:benchmark.share.links.refresh}} rewrites a page
   with today's results under the same address, and revoking deletes the copy. Archives already
   downloaded cannot be taken back.

{{ui:benchmark.share.option.slides}} adds the slideshow beside the page.

## Present it as a slideshow

{{ui:benchmark.page.present}} opens the slideshow in its own window, for screen sharing or
recording. It has one slide per model, with its production and a band of measures, then the
featured comparisons and one chart per measure, ending on a podium. Drive it with the arrow keys,
<kbd>Space</kbd> or a clicker. <kbd>F</kbd> goes full screen, <kbd>C</kbd> switches the clean mode
(no controls, for recording), <kbd>G</kbd> shows an overview and <kbd>?</kbd> the help. A slideshow
made with the model names hidden reveals them after each model or at the end, as you chose when
sharing.
