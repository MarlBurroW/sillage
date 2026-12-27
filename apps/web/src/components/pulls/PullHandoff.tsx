import { isAgentFile, type PullRequestDetailDto, type PullRequestFilesDto, type PullRequestRef } from '@sillage/protocol'
import { Bot, CornerDownLeft, FlaskConical, GitBranch, Play, Wrench } from 'lucide-react'
import { useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import type { ReviewRemarks } from '../../lib/diff-remarks'
import { useTranslate } from '../../lib/i18n'
import { useHandOffPull, usePullRequestLinks, type PullTask } from '../../lib/pull-request-inbox'
import { returnSends, usePhoneLayout } from '../../lib/viewport'
import { useAgentLaunch } from '../AgentLaunch'
import { SettingsSurface } from '../chat/ComposerSettings'
import { SettingsHeading } from '../chat/SettingsPanel'
import { Banner, Button, IconButton, ScreenButton, Segmented, buttonClass } from '../ui'
import { REVIEW_TEXTAREA } from './PullDiscussion'

/** Files named in the warning; past them, their count says enough. */
const NAMED = 3

interface Subject {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  /** Undefined until read: what the change does to agents is said before one opens it. */
  files: PullRequestFilesDto | undefined
  filesFailed: boolean
  remarks: ReviewRemarks
}

/** Hands the pull request to an agent, in a worktree on its commit. The same launch panel as a card's. */
export function PullHandoff(subject: Subject) {
  const t = useTranslate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const label = t('pulls.handoff')
  const phone = usePhoneLayout()
  return (
    <SettingsSurface label={label} side="bottom" inputRef={textarea} disabled={false}
      trigger={phone ? <ScreenButton label={label}><Bot /></ScreenButton> : <IconButton size="sm" label={label}><Bot size={17} /></IconButton>}
      initialFocus={(content, sheet) => (sheet ? null : content.querySelector<HTMLElement>('textarea'))}>
      {(close) => <>
        <SettingsHeading title={label} onClose={() => close()} />
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,var(--sg-safe-bottom))]">
          {subject.pull.projectId
            ? <Handoff {...subject} projectId={subject.pull.projectId} textarea={textarea} onDone={() => close()} />
            : <>
              <p className="text-sm text-ink-soft">{t('pulls.handoff.noProject', { repo: subject.pull.repo })}</p>
              <Link to="/projects/new" className={buttonClass({ variant: 'secondary', size: 'sm', className: 'self-start' })}>{t('pulls.guide.addProject')}</Link>
            </>}
        </div>
      </>}
    </SettingsSurface>
  )
}

function Handoff({ pull, refOf, files, filesFailed, remarks, projectId, textarea, onDone }: Subject & {
  projectId: string
  textarea: RefObject<HTMLTextAreaElement | null>
  onDone: () => void
}) {
  const t = useTranslate()
  const links = usePullRequestLinks(refOf)
  const handOff = useHandOffPull(refOf, projectId)
  const busy = handOff.isPending
  const { config, blocked, usable, memory, remember, controls } = useAgentLaunch({ projectId, busy, inputRef: textarea })
  const [task, setTask] = useState<PullTask>('test')
  const [instruction, setInstruction] = useState('')
  const [withRemarks, setWithRemarks] = useState(true)
  const count = Object.keys(remarks).length
  const forAgents = pull.mine ? [] : (files?.files ?? []).filter((file) => isAgentFile(file.path)).map((file) => file.path)
  const ready = usable && blocked === null && !busy && (files !== undefined || filesFailed)
  // With several, which one the session works for is not ours to guess.
  const cards = (links.data?.cards ?? []).filter((card) => card.projectId === projectId)

  const submit = () => {
    if (!ready) return
    remember({ config, place: memory.place, instruction: '' })
    handOff.mutate({ pull, task, instruction, config, remarks: withRemarks ? remarks : {}, cardId: cards.length === 1 ? cards[0]!.id : null }, { onSuccess: onDone })
  }

  return <>
    <Segmented fill label={t('pulls.handoff.task')} value={task} onChange={setTask} options={[
      { value: 'test', label: t('pulls.handoff.test'), text: t('pulls.handoff.test'), icon: <FlaskConical size={15} /> },
      { value: 'fix', label: t('pulls.handoff.fix'), text: t('pulls.handoff.fix'), icon: <Wrench size={15} /> },
    ]} />
    {controls}
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
      <GitBranch size={12} className="shrink-0" />
      <span className="min-w-0 truncate">{t('pulls.handoff.place')} <span className="font-mono text-ink-soft">{pull.head.slice(0, 7)}</span></span>
    </p>
    {task === 'fix' && count > 0 ? (
      <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
        <input type="checkbox" checked={withRemarks} disabled={busy} onChange={(event) => setWithRemarks(event.target.checked)} className="size-4 shrink-0 accent-[var(--sg-accent)]" />
        {t(count > 1 ? 'pulls.handoff.remarks.many' : 'pulls.handoff.remarks.one', { count })}
      </label>
    ) : null}
    <textarea ref={textarea} rows={2} value={instruction} disabled={busy} aria-label={t('board.launch.instruction')} placeholder={t('pulls.handoff.instruction')}
      onChange={(event) => setInstruction(event.target.value)}
      onKeyDown={(event) => {
        // Same keys as the composer: Enter launches, Shift+Enter adds a line.
        if (!returnSends(event)) return
        event.preventDefault()
        submit()
      }}
      className={REVIEW_TEXTAREA} />
    {pull.outsider ? <Banner tone="caution">{t('pulls.handoff.outsider', { author: pull.author ?? t('pulls.ghost') })}</Banner> : null}
    {forAgents.length > 0 ? (
      <Banner tone="caution">
        {t('pulls.handoff.agentFiles')}
        {forAgents.slice(0, NAMED).map((path) => <span key={path} className="block truncate font-mono text-xs leading-5" title={path}>{path}</span>)}
        {forAgents.length > NAMED ? <span className="block font-mono text-xs">+{forAgents.length - NAMED}</span> : null}
      </Banner>
    ) : null}
    {handOff.error ? <Banner>{handOff.error.message}</Banner> : null}
    <Button size="sm" className="self-end" busy={busy} icon={<Play size={14} />} disabled={!ready} onClick={submit}>
      {t('board.launch.submit')}{busy ? null : <CornerDownLeft size={12} aria-hidden className="opacity-60" />}
    </Button>
  </>
}
