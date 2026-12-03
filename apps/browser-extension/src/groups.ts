/**
 * Colour of the tab group an agent's tabs join, per CLI, so people tell agents apart in the tab
 * strip; the popup repeats it on each tab it lists.
 */
export const GROUP_COLORS: Record<string, `${chrome.tabGroups.Color}`> = {
  claude: 'orange',
  codex: 'grey',
  opencode: 'cyan',
  grok: 'purple',
  antigravity: 'blue',
  copilot: 'green',
}

export const DEFAULT_GROUP_COLOR: `${chrome.tabGroups.Color}` = 'blue'
