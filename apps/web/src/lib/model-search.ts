/**
 * Model search shared by every picker. Ids mix separators (`nanogpt/claude-opus-4.5`): compare
 * words rather than punctuation, and require every typed word in any order, so "opus nano" finds it.
 */
function searchWords(text: string): string {
  return ` ${text.toLocaleLowerCase().replace(/[\s\-_/.:@,()[\]]+/g, ' ').trim()} `
}

/** Whether the fields describing one model (name, id, provider, description) match the query. */
export function matchesModelQuery(fields: (string | null | undefined)[], query: string): boolean {
  const words = searchWords(query).trim()
  if (!words) return true
  const haystack = searchWords(fields.filter(Boolean).join(' '))
  // Also without spaces: "gpt5" should find "gpt-5".
  const joined = haystack.replace(/ /g, '')
  return words.split(' ').every((word) => haystack.includes(word) || joined.includes(word))
}
