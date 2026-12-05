import { NOTIFICATION_MAX_BODY_CHARS, NOTIFICATION_MAX_MARKDOWN_CHARS, NOTIFICATION_MAX_TITLE_CHARS } from '@sillage/protocol'
import { NoticeContentError, noticeText } from '../notifications/notice-content.js'

/** What a check script's notify exit prints, as the notice it becomes; links, actions and files are checked when sent. */
export interface CheckNotice {
  title: string
  body: string
  details: string | null
  links: unknown
  actions: unknown
  files: unknown
}

/**
 * Reads a check's notify output. JSON takes the fields `notify_user` takes, with the same limits:
 * a script writing JSON means its fields. Plain text is the quick form, a shell `echo`: its first
 * line is the title, cut to fit rather than refused, and what follows is the body, with the full
 * text kept as details when it is longer than a toast shows.
 */
export function parseCheckNotice(stdout: string): CheckNotice {
  const text = stdout.trim()
  if (!text) throw new NoticeContentError('The check exited to notify but printed nothing: print a title line, or JSON with a `title`.')
  if (text.startsWith('{')) {
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      throw new NoticeContentError('The check printed JSON that does not parse (output is cut at 20,000 characters).')
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new NoticeContentError('The check printed JSON that is not an object.')
    const fields = data as Record<string, unknown>
    const optional = (name: string, max: number) =>
      fields[name] === undefined || fields[name] === null || fields[name] === '' ? null : noticeText(fields[name], name, max)
    return {
      title: noticeText(fields.title, 'title', NOTIFICATION_MAX_TITLE_CHARS),
      body: optional('body', NOTIFICATION_MAX_BODY_CHARS) ?? '',
      details: optional('details', NOTIFICATION_MAX_MARKDOWN_CHARS),
      links: fields.links,
      actions: fields.actions,
      files: fields.files,
    }
  }
  const [first = '', ...rest] = text.split('\n')
  const remainder = rest.join('\n').trim()
  const short = remainder.length <= NOTIFICATION_MAX_BODY_CHARS && !remainder.includes('\n')
  return {
    title: clip(first.trim(), NOTIFICATION_MAX_TITLE_CHARS),
    body: short ? remainder : clip(remainder.split('\n')[0]!.trim(), NOTIFICATION_MAX_BODY_CHARS),
    details: short ? null : clip(remainder, NOTIFICATION_MAX_MARKDOWN_CHARS),
    links: undefined,
    actions: undefined,
    files: undefined,
  }
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}
