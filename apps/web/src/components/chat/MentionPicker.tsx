import { Bot, ChevronRight, FileCode, Folder } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { AgentInfoDto } from '@sillage/protocol'
import { mentionPath, type FileMatchDto } from '../../lib/files'
import { cx, IconButton } from '../ui'
import { TooltipButton } from '../ui/Tooltip'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { pickSuggestion, SUGGESTIONS_ID, SuggestionList, suggestionOption } from './SuggestionList'

/**
 * Mention suggestions above the input because phone keyboards would hide lists beneath it.
 * Sub-agents the CLI can delegate to come first, then files: `active` counts across both.
 */
export function MentionPicker({
  agents = [],
  onPickAgent,
  files,
  active,
  loading,
  failed,
  onPick,
  onOpen,
  onHover,
}: {
  /** Sub-agents matching the query, for CLIs that take `@name` as a delegation hint. */
  agents?: AgentInfoDto[]
  onPickAgent?: (agent: AgentInfoDto) => void
  files: FileMatchDto[]
  active: number
  loading: boolean
  /** The listing request failed: say so rather than claim nothing matches. */
  failed: boolean
  onPick: (file: FileMatchDto) => void
  /** Lists what a folder holds instead of mentioning it: Tab does the same from the keyboard. */
  onOpen: (file: FileMatchDto) => void
  onHover: (index: number) => void
}) {
  const t = useTranslate()
  const list = useRef<HTMLUListElement>(null)

  // Reveal active keyboard entries inside this list without scrolling conversations behind.
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!usePhoneLayout()) {
    return <SuggestionList label={t(agents.length ? 'mention.picker.ariaAgents' : 'mention.picker.aria')} active={active} onHover={onHover}
      empty={loading ? null : t(failed ? 'mention.picker.error' : 'mention.picker.empty')}
      onPick={(index) => { const agent = agents[index]; if (agent) onPickAgent?.(agent); else onPick(files[index - agents.length]!) }}
      items={[
        ...agents.map((agent) => ({ key: `agent:${agent.name}`, icon: <Bot size={16} />, name: `@${agent.name}`, detail: agent.description || t('mention.picker.agent') })),
        ...files.map((file) => ({
          key: mentionPath(file), icon: file.isDirectory ? <Folder size={16} /> : <FileCode size={16} />,
          name: file.isDirectory ? `${file.name}/` : file.name, detail: mentionPath(file), mono: 'detail' as const,
          aside: file.isDirectory ? (
            <IconButton size="sm" tabIndex={-1} role="option" aria-selected={false} aria-keyshortcuts="Tab"
              label={t('mention.picker.open')} {...pickSuggestion(() => onOpen(file))}><ChevronRight size={14} /></IconButton>
          ) : undefined,
        })),
      ]} />
  }

  if (!loading && files.length === 0 && agents.length === 0) {
    return (
      <div className="surface mb-1.5 rounded-lg border border-line p-2.5 text-xs text-ink-faint shadow-float">
        {t(failed ? 'mention.picker.error' : 'mention.picker.empty')}
      </div>
    )
  }

  return (
    <ul
      ref={list} id={SUGGESTIONS_ID}
      role="listbox"
      aria-label={t(agents.length ? 'mention.picker.ariaAgents' : 'mention.picker.aria')}
      className="surface mb-1.5 max-h-[min(14rem,calc(var(--sg-app-height,100dvh)-14rem))] overflow-y-auto overscroll-contain rounded-lg border border-line p-1 shadow-float"
    >
      {agents.map((agent, index) => (
        <li
          key={`agent:${agent.name}`}
          role="presentation"
          className={cx('flex items-center rounded-md', index === active ? 'bg-accent-wash text-ink' : 'text-ink-soft')}
        >
          <button
            type="button"
            {...suggestionOption(index, active)}
            {...pickSuggestion(() => onPickAgent?.(agent))}
            onMouseEnter={() => onHover(index)}
            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
          >
            <Bot size={13} className="shrink-0 text-ink-faint" />
            <span className="shrink-0">@{agent.name}</span>
            <span className="min-w-0 flex-1 truncate text-right text-11 text-ink-soft">
              {agent.description || t('mention.picker.agent')}
            </span>
          </button>
        </li>
      ))}
      {files.map((file, fileIndex) => {
        const index = agents.length + fileIndex
        const Icon = file.isDirectory ? Folder : FileCode
        return (
          <li
            key={mentionPath(file)}
            role={file.isDirectory ? 'group' : 'presentation'}
            aria-label={file.isDirectory ? mentionPath(file) : undefined}
            className={cx('flex items-center rounded-md', index === active ? 'bg-accent-wash text-ink' : 'text-ink-soft')}
          >
            <button
              type="button"
              {...suggestionOption(index, active)}
              {...pickSuggestion(() => onPick(file))}
              onMouseEnter={() => onHover(index)}
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
            >
              <Icon size={13} className="shrink-0 text-ink-faint" />
              <span className="shrink-0">{file.isDirectory ? `${file.name}/` : file.name}</span>
              <span className="min-w-0 flex-1 truncate text-right font-mono text-11 text-ink-soft">
                {mentionPath(file)}
              </span>
            </button>
            {file.isDirectory ? (
              <TooltipButton
                type="button"
                tabIndex={-1}
                role="option"
                aria-selected={false}
                aria-keyshortcuts="Tab"
                aria-label={t('mention.picker.open')}
                {...pickSuggestion(() => onOpen(file))}
                onMouseEnter={() => onHover(index)}
                className="mr-0.5 grid size-10 shrink-0 place-items-center rounded text-ink-faint hover:text-ink"
              >
                <ChevronRight size={14} />
              </TooltipButton>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
