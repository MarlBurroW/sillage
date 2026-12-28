import MarkdownIt from 'markdown-it'
import { sessionReference, sessionReferenceRanges } from '@sillage/protocol'
import type Token from 'markdown-it/lib/token.mjs'
import { desktopFileAction, VIEWABLE_IMAGE_TYPES, cardReferenceRanges, isMockupPath } from '@sillage/protocol'
import { highlightRanges } from './composer-highlights'
import { rawFileUrl } from './files-io'
import type { WorkspaceScope } from './workspace-scope'

/**
 * Markdown rendering: markdown-it produces the structure, while code blocks and tables are
 * extracted for React rendering. Their toolbars (copy, download, wrapping, CSV export) require
 * state; rebuilding them manually in the DOM afterward, as the original copy button did, no longer
 * works.
 */

/**
 * `html: false` escapes raw model HTML instead of interpreting it. This is the only protection
 * needed here and is preferable to sanitizing afterward.
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: true })

/**
 * Automatically detect only links with a scheme. linkify-it's fuzzy mode links anything resembling
 * `name.tld`, but `.md`, `.sh`, `.io`, and `.ts` are real top-level domains: CLAUDE.md became a
 * link to `http://claude.md`, outside Sillage's control. For messages constantly citing files, this
 * rule is especially error-prone and sends users elsewhere. As a tradeoff, `github.com/org/repo`
 * without `https://` remains text. Models write complete URLs, and copying a URL is preferable to a
 * filename leading elsewhere.
 */
md.linkify.set({ fuzzyLink: false })

/**
 * Agents cite local files as `[report](file:///Users/…/report.html)`. markdown-it refuses the
 * `file:` scheme outright, so the whole link stayed as raw Markdown source. Accept it here: the
 * file-path pass below turns such a target into an editor button or inert text, and no `file:`
 * address ever reaches an `href` or `src`.
 */
const FILE_URL = /^file:/i
const validateLink = md.validateLink
md.validateLink = (url) => FILE_URL.test(url.trim()) || validateLink(url)

/** Checkbox marker at the start of a list item, following GitHub conventions. */
const TASK_MARKER = /^\[([ xX])\]\s+/

/**
 * Task-list checkboxes. markdown-it does not implement this extension: the marker remains plain
 * text at the start of the item's first paragraph. Replace it with a real disabled checkbox because
 * the thread is read-only.
 */
md.core.ruler.push('sg_task_lists', (state) => {
  const tokens = state.tokens

  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]?.type !== 'list_item_open') continue

    // Item content starts with a paragraph whose `inline` token carries the text. An empty item
    // lacks this structure.
    const inline = tokens[i + 2]
    if (inline?.type !== 'inline') continue

    const first = inline.children?.[0]
    if (first?.type !== 'text') continue

    const match = TASK_MARKER.exec(first.content)
    if (!match) continue

    first.content = first.content.slice(match[0].length)
    tokens[i]?.attrJoin('class', 'sg-task-item')

    const checkbox = new state.Token('html_inline', '', 0)
    checkbox.content = `<input type="checkbox" disabled${match[1] === ' ' ? '' : ' checked'}>`
    inline.children?.unshift(checkbox)
  }

  return true
})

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
function pathCandidate(content: string, spaces = false, bareName = false): string | null {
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
function pathTarget(target: string | null, base?: string, bareName = false): string | null {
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
function decodeTarget(target: string): string {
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
function isViewableImage(path: string): boolean {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return extension in VIEWABLE_IMAGE_TYPES
}

/**
 * Make code spans, links, and images naming workspace files clickable. Only paths in `known` are
 * transformed: rendering applies an existing answer instead of deciding. Without `known`, this pass
 * merely collects candidates for the caller to submit. An attribute carries the path and a
 * delegated listener opens the tab: injected HTML has no React component for `onClick`. Mark
 * unconfirmed link or image targets `data-sg-drop` to render them as text. Browsers interpret `<a
 * href="/home/…">` as a site path, which would leave Sillage for a nonexistent page. Inert text is
 * preferable to a misleading link, as with `fuzzyLink: false`.
 */
function markFilePaths(md: MarkdownIt): void {
  md.core.ruler.push('sg_file_paths', (state) => {
    const env = state.env as MarkdownEnv

    /** Mark a token carrying a path and indicate whether it was confirmed. */
    const mark = (token: Token, path: string): boolean => {
      env.candidates?.add(path)
      if (env.knownFiles?.has(path)) {
        token.attrSet('data-sg-path', path)
        return true
      }
      token.attrSet('data-sg-drop', '')
      return false
    }

    for (const token of state.tokens) {
      if (token.type !== 'inline') continue

      const children = token.children ?? []
      for (let i = 0; i < children.length; i += 1) {
        const child = children[i]
        if (!child) continue

        if (child.type === 'code_inline') {
          const path = pathCandidate(child.content)
          // An unconfirmed code span remains a code span: it was never clickable, so nothing needs removing.
          if (path) {
            env.candidates?.add(path)
            if (env.knownFiles?.has(path)) {
              child.attrSet('data-sg-path', path)
              const line = lineSpec(child.content)
              if (line) child.attrSet('data-sg-line', line)
            }
          }
          continue
        }

        if (child.type === 'image') {
          const src = child.attrGet('src')
          const path = pathTarget(src, env.base)
          if (!path) {
            // A `file:` address the workspace cannot name must not become a browser request.
            if (src && FILE_URL.test(src)) child.attrSet('data-sg-drop', '')
            continue
          }
          if (!mark(child, path)) continue

          // Use the workspace read URL as the source: a disk path is not a browser-accessible
          // address. Without a scope, or for a type rejected by the read route, render a clickable
          // path rather than a broken image; `![x](notes.md)` is valid input.
          if (env.scope && isViewableImage(path)) {
            child.attrSet('src', rawFileUrl(env.scope, path))
          } else {
            child.attrSet('data-sg-flat', '')
          }
          continue
        }

        if (child.type === 'link_open') {
          const href = child.attrGet('href')
          const path = pathTarget(href, env.base, env.folderLinks)
          // As for images: an unusable `file:` target renders as text rather than as a link.
          const dropped = !path && !!href && FILE_URL.test(href)
          if (!path && !dropped) continue
          if (dropped) child.attrSet('data-sg-drop', '')
          const known = path ? mark(child, path) : false
          const line = known && href ? lineSpec(decodeTarget(href)) : null
          if (line) child.attrSet('data-sg-line', line)
          // Links cannot nest: the first closing token belongs to this link. Mark it too so
          // rendering knows which tag to close.
          const close = children.slice(i + 1).find((next) => next.type === 'link_close')
          close?.attrSet(known ? 'data-sg-path' : 'data-sg-drop', '')
        }
      }
    }
    return true
  })

  /**
   * Outgoing links must not be able to manipulate the Sillage tab. Links naming files become
   * buttons, like cited paths.
   */
  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]
    if (!token) return ''

    const path = token.attrGet('data-sg-path')
    // Use a button instead of a rewritten `<a>`: keyboard-accessible and announced as an action,
    // without an href the browser could follow.
    if (path !== null) {
      const line = token.attrGet('data-sg-line')
      const lineAttr = line ? ` data-sg-line="${md.utils.escapeHtml(line)}"` : ''
      return `<button type="button" class="sg-file" data-sg-path="${md.utils.escapeHtml(path)}"${lineAttr}>`
    }
    if (token.attrGet('data-sg-drop') !== null) return ''

    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
    return self.renderToken(tokens, idx, options)
  }

  md.renderer.rules.link_close = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]
    if (!token) return ''
    if (token.attrGet('data-sg-path') !== null) return '</button>'
    if (token.attrGet('data-sg-drop') !== null) return ''
    return self.renderToken(tokens, idx, options)
  }

  /**
   * Show workspace images directly in the thread: they are usually screenshots, and the wrapping
   * button still allows opening them with one click. An unconfirmed source retains alt text instead
   * of displaying a broken image.
   */
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    if (!token) return ''

    const alt = self.renderInlineAsText(token.children ?? [], options, env)
    if (token.attrGet('data-sg-drop') !== null) return md.utils.escapeHtml(alt)

    const path = token.attrGet('data-sg-path')
    if (path === null) {
      token.attrSet('alt', alt)
      return `<button type="button" class="sg-file-image">${self.renderToken(tokens, idx, options)}</button>`
    }

    // Confirmed but undisplayable file: use the same button as for a cited path, labeled with alt
    // text when available, otherwise the path.
    if (token.attrGet('data-sg-flat') !== null) {
      const label = md.utils.escapeHtml(alt || path)
      return `<button type="button" class="sg-file" data-sg-path="${md.utils.escapeHtml(path)}">${label}</button>`
    }

    token.attrSet('alt', alt)
    // The marker belongs to the wrapping button, not the image itself.
    token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'data-sg-path')
    return (
      `<button type="button" class="sg-file-image" data-sg-path="${md.utils.escapeHtml(path)}">` +
      `<img${self.renderAttrs(token)}>` +
      '</button>'
    )
  }

  /**
   * Render a confirmed path as a button rather than clickable `<code>`: this provides keyboard
   * access and action semantics that a listener on an inert element cannot provide.
   */
  md.renderer.rules.code_inline = (tokens, idx, _options, _env, self) => {
    const token = tokens[idx]
    const content = md.utils.escapeHtml(token?.content ?? '')
    if (!token?.attrGet('data-sg-path')) return `<code>${content}</code>`

    return `<button type="button" class="sg-file"${self.renderAttrs(token)}>${content}</button>`
  }
}

/** Reference slots mount React links that share the sidebar's session details. */
function markSessionReferences(md: MarkdownIt): void {
  md.core.ruler.push('sg_session_refs', state => {
    const env = state.env as MarkdownEnv
    if (!env.projectId) return
    const ranges = (value: string) => sessionReferenceRanges(value, env.origin)
      .filter(ref => (env.projectId === null || env.anyProject || !ref.projectId || ref.projectId === env.projectId) && (ref.explicit || env.sessionIds?.has(ref.id)))
    const slot = (id: string) => {
      const token = new state.Token('html_inline', '', 0)
      token.meta = { sessionReference: sessionReference(id) }
      token.content = '<span data-sg-session-ref="' + md.utils.escapeHtml(id) + '"></span>'
      return token
    }
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue
      const children: Token[] = []
      let inLink = 0
      for (let index = 0; index < token.children.length; index++) {
        const child = token.children[index]!
        if (child.type === 'link_open') {
          const href = child.attrGet('href') ?? ''
          const reference = ranges(href).find(ref => ref.start === 0 && ref.end === href.length)
          const close = token.children.findIndex((next, i) => i > index && next.type === 'link_close')
          if (reference && close !== -1) {
            children.push(slot(reference.id))
            index = close
            continue
          }
          inLink++
        }
        if (child.type === 'link_close') inLink--
        const found = inLink === 0 && (child.type === 'text' || child.type === 'code_inline') ? ranges(child.content) : []
        // Code containing commands remains copyable code.
        if (!found.length || (child.type === 'code_inline' && (found.length !== 1 || found[0]!.start !== 0 || found[0]!.end !== child.content.length))) {
          children.push(child)
          continue
        }
        let at = 0
        const text = (content: string) => {
          if (!content) return
          const plain = new state.Token('text', '', 0)
          plain.content = content
          children.push(plain)
        }
        for (const ref of found) {
          text(child.content.slice(at, ref.start))
          children.push(slot(ref.id))
          at = ref.end
        }
        text(child.content.slice(at))
      }
      token.children = children
    }
  })
}
markSessionReferences(md)
markFilePaths(md)

/**
 * Make `card:12` references to board cards clickable, shown as `#12`. Only numbers in `cards` are
 * transformed, like file paths: a missing card remains text rather than a dead link. A bare `#12`
 * is never a card: it usually means the repository's pull request or issue. Never modify code or links, only text tokens outside links. The button
 * carries the number; a delegated listener opens and previews the card.
 */
function markCardReferences(md: MarkdownIt): void {
  md.core.ruler.push('sg_card_refs', (state) => {
    const known = (state.env as MarkdownEnv).cards
    if (!known || known.size === 0) return true

    const text = (content: string): Token => {
      const token = new state.Token('text', '', 0)
      token.content = content
      return token
    }

    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue
      const children: Token[] = []
      let inLink = 0
      for (const child of token.children) {
        if (child.type === 'link_open') inLink += 1
        if (child.type === 'link_close') inLink -= 1
        const ranges = child.type === 'text' && inLink === 0
          ? cardReferenceRanges(child.content).filter((range) => known.has(range.number))
          : []
        if (ranges.length === 0) {
          children.push(child)
          continue
        }
        let at = 0
        for (const range of ranges) {
          if (range.start > at) children.push(text(child.content.slice(at, range.start)))
          const button = new state.Token('html_inline', '', 0)
          button.content = `<button type="button" class="sg-card-ref" data-sg-card="${range.number}">#${range.number}</button>`
          children.push(button)
          at = range.end
        }
        if (at < child.content.length) children.push(text(child.content.slice(at)))
      }
      token.children = children
    }
    return true
  })
}

markCardReferences(md)

/**
 * Mark what left with a user message as more than text, as the composer did: files sent as
 * mentions (`@path`), skills attached (`$name`), a leading command the CLI knew. The marked text
 * stays a text token, so the file path rule that runs next can still make a known path clickable
 * inside the mark. Only text outside links and code, like card references.
 */
function markResources(md: MarkdownIt): void {
  md.core.ruler.before('sg_file_paths', 'sg_resources', (state) => {
    const resources = (state.env as MarkdownEnv).resources
    if (!resources || (!resources.mentions.length && !resources.skills.length && !resources.command)) return true

    const piece = (type: string, content: string): Token => {
      const token = new state.Token(type, '', 0)
      token.content = content
      return token
    }
    // A command only counts at the very start of the message.
    let first = true
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue
      const children: Token[] = []
      let inLink = 0
      for (const child of token.children) {
        if (child.type === 'link_open') inLink += 1
        if (child.type === 'link_close') inLink -= 1
        const commands = first && resources.command ? [resources.command] : []
        first = false
        const ranges = child.type === 'text' && inLink === 0
          ? highlightRanges(child.content, { mentions: resources.mentions, skills: resources.skills, commands })
          : []
        if (ranges.length === 0) {
          children.push(child)
          continue
        }
        let at = 0
        for (const range of ranges) {
          if (range.start > at) children.push(piece('text', child.content.slice(at, range.start)))
          children.push(piece('html_inline', `<mark class="sg-resource" data-kind="${range.kind}">`))
          children.push(piece('text', child.content.slice(range.start, range.end)))
          children.push(piece('html_inline', '</mark>'))
          at = range.end
        }
        if (at < child.content.length) children.push(piece('text', child.content.slice(at)))
      }
      token.children = children
    }
    return true
  })
}

markResources(md)

/** Inputs and outputs of the rendering pass. */
interface MarkdownEnv {
  sessionIds?: Pick<ReadonlySet<string>, 'has'>
  projectId?: string | null
  /** The project may reach the account's other projects: links to their sessions are references too. */
  anyProject?: boolean
  origin?: string
  /** Potential paths encountered, to submit to the server. */
  candidates?: Set<string>
  /** A link to a top-level folder like [Build](dist) may be a bare name. Code spans still require a path. */
  folderLinks?: boolean
  /** Paths the server confirmed as files or local Desktop folders. */
  knownFiles?: Set<string>
  /**
   * Scope of these paths, used to build image read URLs. Absent outside conversations: disk images
   * then remain alt text.
   */
  scope?: WorkspaceScope
  /** Rendered document's directory, the base for relative links. See `pathTarget`. */
  base?: string
  /** Card numbers from the board associated with the text. See `markCardReferences`. */
  cards?: Set<number>
  /** What a user message carried beyond its text. See `markResources`. */
  resources?: MessageResources
  /** Show HTML files written as images live (agent messages), rather than as links to the file. */
  mockups?: boolean
}

export interface MessageResources {
  mentions: string[]
  skills: string[]
  command: string | null
}

/** Content segment to be rendered by the React component. */
export type MarkdownSegment =
  | { kind: 'html'; html: string }
  | { kind: 'code'; language: string; code: string }
  | { kind: 'table'; html: string; rows: string[][] }
  /** A confirmed file link with a line range alone in its paragraph: show those lines. */
  | { kind: 'excerpt'; path: string; spec: string }
  /** HTML files written as images, alone in their paragraphs: options of one design, shown live. */
  | { kind: 'mockups'; items: MockupRef[] }

export interface MockupRef {
  path: string
  label: string
}

interface MarkdownDocument {
  segments: MarkdownSegment[]
  /** Potential paths in the document, whether made clickable or not. */
  candidates: Set<string>
}

/**
 * Path and range of a paragraph made only of one confirmed file link to a range of lines: writing
 * a range on its own line says "look at this block", where a location inside a sentence only points.
 * Ranges only, since a single line is a pointer even when alone.
 */
function excerptLink(inline: Token | undefined): { path: string; spec: string } | null {
  if (inline?.type !== 'inline') return null
  const children = (inline.children ?? []).filter((child) => !(child.type === 'text' && !child.content.trim()))
  const first = children[0]
  const single = first?.type === 'code_inline' ? children.length === 1
    : first?.type === 'link_open' && children.at(-1)?.type === 'link_close'
      && children.slice(1, -1).every((child) => child.type !== 'link_open')
  if (!first || !single) return null
  const path = first.attrGet('data-sg-path')
  const spec = first.attrGet('data-sg-line')
  return path && spec?.includes('-') ? { path, spec } : null
}

/**
 * Mockups of a paragraph made only of images naming HTML files. Not checked against the server's
 * known files: the message keeps its own copy, which outlives the file, and the frame says when
 * there is neither.
 */
function mockupImages(inline: Token | undefined, base: string | undefined): MockupRef[] {
  if (inline?.type !== 'inline') return []
  const items: MockupRef[] = []
  for (const child of inline.children ?? []) {
    if (child.type === 'softbreak' || child.type === 'hardbreak' || (child.type === 'text' && !child.content.trim())) continue
    const path = child.type === 'image' ? pathTarget(child.attrGet('src'), base) : null
    if (!path || !isMockupPath(path)) return []
    items.push({ path, label: child.content.trim() || (path.split('/').pop() ?? path) })
  }
  return items
}

/** Cell text with markup removed, for CSV export. */
function cellText(inline: Token | undefined): string {
  if (!inline?.children) return inline?.content ?? ''
  return inline.children
    .filter((child) => child.type === 'text' || child.type === 'code_inline' || child.meta?.sessionReference)
    .map((child) => child.meta?.sessionReference ?? child.content)
    .join('')
    .trim()
}

/** Table cells in row order, including the header. */
function tableRows(tokens: Token[], start: number, end: number): string[][] {
  const rows: string[][] = []
  let current: string[] | null = null

  for (let i = start; i < end; i += 1) {
    const token = tokens[i]
    if (!token) continue

    if (token.type === 'tr_open') {
      current = []
    } else if (token.type === 'tr_close') {
      if (current) rows.push(current)
      current = null
    } else if (token.type === 'th_open' || token.type === 'td_open') {
      current?.push(cellText(tokens[i + 1]))
    }
  }

  return rows
}

/**
 * Split the document into segments. Render tokens outside code blocks and tables together through
 * markdown-it, rather than individually: this is the only way to preserve its exact HTML output.
 */
export function parseMarkdown(
  text: string,
  options: Omit<MarkdownEnv, 'candidates'> = {},
): MarkdownDocument {
  const candidates = new Set<string>()
  const env: MarkdownEnv = { candidates, ...options }
  const tokens = md.parse(text, env)
  const segments: MarkdownSegment[] = []

  let htmlStart = 0
  const flushHtml = (end: number) => {
    if (end <= htmlStart) return
    const html = md.renderer.render(tokens.slice(htmlStart, end), md.options, env)
    if (html.trim()) segments.push({ kind: 'html', html })
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (!token) continue

    if (token.type === 'fence') {
      flushHtml(i)
      segments.push({
        kind: 'code',
        // `info` may contain metadata after the language (`ts title=...`).
        language: token.info.trim().split(/\s+/)[0] ?? '',
        code: token.content.replace(/\n$/, ''),
      })
      htmlStart = i + 1
      continue
    }

    // Consecutive mockups are options of the same thing: one card to compare them.
    if (options.mockups && token.type === 'paragraph_open' && token.level === 0) {
      const items: MockupRef[] = []
      let end = i
      while (tokens[end]?.type === 'paragraph_open' && tokens[end + 2]?.type === 'paragraph_close') {
        const found = mockupImages(tokens[end + 1], options.base)
        if (found.length === 0) break
        items.push(...found)
        end += 3
      }
      if (items.length > 0) {
        flushHtml(i)
        segments.push({ kind: 'mockups', items })
        htmlStart = end
        i = end - 1
        continue
      }
    }

    const excerpt = token.type === 'paragraph_open' && token.level === 0 ? excerptLink(tokens[i + 1]) : null
    if (excerpt && tokens[i + 2]?.type === 'paragraph_close') {
      flushHtml(i)
      segments.push({ kind: 'excerpt', ...excerpt })
      htmlStart = i + 3
      i += 2
      continue
    }

    if (token.type === 'table_open') {
      const close = tokens.findIndex((entry, index) => index > i && entry.type === 'table_close')
      if (close === -1) continue

      flushHtml(i)
      segments.push({
        kind: 'table',
        html: md.renderer.render(tokens.slice(i, close + 1), md.options, env),
        rows: tableRows(tokens, i, close + 1),
      })
      htmlStart = close + 1
      i = close
    }
  }

  flushHtml(tokens.length)
  return { segments, candidates }
}
