const SKIPPED = /(?:\s|\uFEFF)+|<!--(?:-?>|[\s\S]*?--!?>)|<\?[^>]*>/y
const TAGS = [/<!doctype[^>]*>/iy, /<html(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/iy, /<head(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/iy]

/**
 * Where a script must go to run first in an HTML page: after its `<head>` tag, else after `<html>`,
 * else after the doctype; null when it opens with none of them. All three are optional in HTML.
 *
 * Only the opening of the document is read, never searched: a `<header>`, or a `<head>` written in
 * a comment or a string of the page's own script, is not the head, and injecting a `</script>`
 * into that string would close the script and print its source on the page.
 */
export function headStart(html: string): number | null {
  let position = 0
  let found: number | null = null
  const read = (pattern: RegExp) => {
    pattern.lastIndex = position
    if (!pattern.test(html)) return false
    position = pattern.lastIndex
    return true
  }
  for (const tag of TAGS) {
    while (read(SKIPPED));
    if (read(tag)) found = position
  }
  return found
}
