/**
 * The one thing every benchmark run is told besides its prompt: how the harness collects and shows
 * what it makes. A run otherwise gets no Sillage context, so agents that looked for where to put
 * their result found the conversation outputs folder through the guide and delivered there, out of
 * the comparison, and others left a preview server running, which kept their run open until someone
 * stopped it (card:344). Same text for every variant and CLI, so it favours none of them: it says
 * nothing about the task, only about the harness.
 */
export const BENCHMARK_RUN_NOTE = [
  'This conversation is one run of a benchmark: the same request goes to several agents, each in its own empty folder, and nobody may be watching the thread while it runs.',
  'Your working directory is this run\'s folder, and so is `$SILLAGE_OUTPUT_DIR`. Put everything you deliver there: when your turn ends, Sillage collects that folder as your result and shows its files to the person comparing the runs. Nothing outside it is collected.',
  'Sillage serves the folder\'s files over HTTP as a static host would, with pages in a sandbox that has no cookies or storage of its own, so a page needs no server of yours. Stop any server or background process you started before you finish: the run stays open while one runs.',
].join(' ')
