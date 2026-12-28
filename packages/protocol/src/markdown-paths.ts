import { VIEWABLE_IMAGE_TYPES } from './api.js'
import { desktopFileAction } from './desktop-files.js'

// The journal and the Markdown renderer must agree on the path used to key each message's copy.
/**
 * Content in a code span worth submitting to the server. Deliberately broad coarse filter: it only
 * avoids shell commands and URLs, leaving the workspace to decide what is a file. Shape proves
 * nothing: `text/plain`, `fs/promises`, and `@sillage/protocol` all resemble paths. Accept and
 * strip `:12` or `:12:5` grep location suffixes: the path exists, but the location is not passed to
 * the editor.
 */
const PATH_CANDIDATE = /^(?!-)(?!\w+:\/\/)[\w./@+-]{1,300}$/
const PATH_CANDIDATE_WITH_SPACES = /^(?!-)(?!\w+:\/\/)(?! )[\p{L}\p{N}\p{M}_./@+ &()'-]{1,300}(?<! )$/u
/** Location written after a path: `:42`, `:42:5` (grep, compilers) or the range `:42-60`. */
const LINE_SUFFIX = /:(\d+)(?:-(\d+)|:(\d+))?$/
/** GitHub's anchor form in link targets: `#L42` or `#L42-L60`. */
const LINE_ANCHOR = /#L(\d+)(?:-L?(\d+))?$/
const WINDOWS_ABSOLUTE = /^\/?[a-z]:[/\\](?![/\\])/i
const WINDOWS_PATH_BODY = /^[\p{L}\p{N}\p{M}_ ./@+&()'-]{1,300}$/u

/**
 * Line location written after a path, normalized to `42`, `42-60` or `42:5`, or null. The editor
 * opens there; a backwards or zero range keeps only its valid start.
 */
export function lineSpec(content: string): string | null {
  const match = LINE_SUFFIX.exec(content) ?? LINE_ANCHOR.exec(content)
  const start = Number(match?.[1])
  if (!match || !(start >= 1)) return null
  const end = Number(match[2])
  if (end > start) return `${start}-${end}`
  const column = Number(match[3])
  if (column >= 1) return `${start}:${column}`
  return String(start)
}

/**
 * Path carried by a code span or link target, or null if it cannot be one. Spaces are allowed only
 * in link targets, where `%20` marks them deliberately; in a code span they mostly separate words
 * (`see foo.ts`), and each false candidate would cost a server lookup.
 */
export function pathCandidate(content: string, spaces = false, bareName = false): string | null {
  // Strip the written `./` prefix: the workspace expects a path relative to its root.
  let path = content.replace(LINE_SUFFIX, '').replace(/^\.\//, '')
  // Agents also write URL-shaped drive paths (/D:/...), which Windows cannot resolve as-is.
  if (WINDOWS_ABSOLUTE.test(path)) {
    path = path.replace(/^\//, '').replace(/\\/g, '/')
    if (!WINDOWS_PATH_BODY.test(path.slice(3))) return null
  } else if (!(spaces ? PATH_CANDIDATE_WITH_SPACES : PATH_CANDIDATE).test(path)) return null
  // A path with no separator or extension is a word: `useState`, `null`, `main`. This excludes
  // `Makefile` and `LICENSE` unless written with their directory; otherwise every backticked word
  // in a sentence would reach the server.
  if (!bareName && !path.includes('/') && !/\.\w{1,10}$/.test(path) && !desktopFileAction(path)) return null
  // A `.` or `..` segment leaves the workspace or identifies nothing within it.
  if (/(^|\/)\.\.?($|\/)/.test(path)) return null
  return path
}

/**
 * Link or image target that cannot name a file: it has a scheme (`https:`, `mailto:`), is
 * protocol-relative, or is an anchor. Drive-qualified Windows paths are handled separately.
 */
const NON_PATH_TARGET = /^(\w+:|\/\/|#)/
/** `file:` prefix of a URL naming a file on this machine; another host names a network share. */
const LOCAL_FILE_URL = /^file:(?:\/\/(?:localhost)?)?(?=\/)/i

/**
 * Path carried by a link or image target, or null if it leads elsewhere. Decode markdown-it's
 * percent-encoded target (spaces become `%20`) before checking it; otherwise `PATH_CANDIDATE`
 * rejects paths with spaces and the editor receives a path different from the one on disk. `base`
 * is the document's directory when available: in an editor document, `[before](capture.png)` refers
 * to the neighboring screenshot rather than the workspace root. This matches GitHub and the
 * authoring agent's convention.
 */
export function pathTarget(target: string | null, base?: string, bareName = false): string | null {
  if (!target) return null
  // The line anchor goes before the scheme test: a bare `#L42` stays an in-page anchor.
  let decoded = decodeTarget(target).replace(/(.)#L\d+(?:-L?\d+)?$/, '$1')
  if (NON_PATH_TARGET.test(decoded) && !WINDOWS_ABSOLUTE.test(decoded)) return null
  if (base !== undefined && !decoded.startsWith('/') && !WINDOWS_ABSOLUTE.test(decoded)) {
    const joined = joinPath(base, decoded)
    if (joined === null) return null
    decoded = joined
  }
  return pathCandidate(decoded, true, bareName)
}

/** Link target as written on disk: no `file:` prefix nor percent-encoding. */
export function decodeTarget(target: string): string {
  // `file:///C:/…` leaves `/C:/…`, the URL-shaped drive path handled by `pathCandidate`.
  const bare = target.replace(LOCAL_FILE_URL, '')
  try {
    return decodeURI(bare)
  } catch {
    // Invalid escape sequence: use the target as written.
    return bare
  }
}

/**
 * Resolve `target` from directory `base`, including `.` and `..`. Return null if it climbs above a
 * relative base: it would leave the workspace and the server would reject it anyway.
 */
function joinPath(base: string, target: string): string | null {
  const absolute = base.startsWith('/')
  const segments = base.split('/').filter(Boolean)
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment !== '..') segments.push(segment)
    else if (segments.pop() === undefined && !absolute) return null
  }
  return `${absolute ? '/' : ''}${segments.join('/')}`
}

/** A type served as an image by `file/raw`; other types have nothing to display. */
export function isViewableImage(path: string): boolean {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return Object.hasOwn(VIEWABLE_IMAGE_TYPES, extension)
}
