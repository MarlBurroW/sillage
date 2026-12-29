import { isAgentFile, type PullRequestDetailDto, type PullRequestFilesDto, type PullRequestRef } from '@sillage/protocol'
import { Bot, CornerDownLeft, FlaskConical, GitBranch, Play, Wrench } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import type { ReviewRemarks } from '../../lib/diff-remarks'
import { useTranslate } from '../../lib/i18n'
import { useHandOffPull, usePullRequestLinks, type PullTask } from '../../lib/pull-request-inbox'
import { returnSends } from '../../lib/viewport'
import { useAgentLaunch } from '../AgentLaunch'
import { SettingsSurface } from '../chat/ComposerSettings'
import { SettingsHeading } from '../chat/SettingsPanel'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, CheckBox, ChoiceList, FieldLabel, ScreenButton, Segmented, TextArea, buttonClass } from '../ui'
import { PHONE_TEXTAREA } from './ReviewDialog'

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

/** Hands the pull request to an agent, in a worktree on its commit, on a phone. Larger screens have `HandoffWindow`. */
export function PullHandoff(subject: Subject) {
  const t = useTranslate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const label = t('pulls.handoff')
  return (
    <SettingsSurface label={label} side="bottom" inputRef={textarea} disabled={false}
      trigger={<ScreenButton label={label}><Bot /></ScreenButton>}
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

/** What a hand over needs, however it is laid out. */
function useHandoff({ pull, refOf, files, filesFailed, remarks }: Subject, projectId: string, textarea: RefObject<HTMLTextAreaElement | null>, onDone: () => void) {
  const links = usePullRequestLinks(refOf)
  const handOff = useHandOffPull(refOf, projectId)
  const busy = handOff.isPending
  const { config, blocked, usable, memory, remember, controls } = useAgentLaunch({ projectId, busy, inputRef: textarea })
  const [task, setTask] = useState<PullTask>('test')
  const [instruction, setInstruction] = useState('')
  const [withRemarks, setWithRemarks] = useState(true)
  const forAgents = pull.mine ? [] : (files?.files ?? []).filter((file) => isAgentFile(file.path)).map((file) => file.path)
  const ready = usable && blocked === null && !busy && (files !== undefined || filesFailed)
  // With several, which one the session works for is not ours to guess.
  const cards = (links.data?.cards ?? []).filter((card) => card.projectId === projectId)
  const submit = () => {
    if (!ready) return
    remember({ config, place: memory.place, instruction: '' })
    handOff.mutate({ pull, task, instruction, config, remarks: withRemarks ? remarks : {}, cardId: cards.length === 1 ? cards[0]!.id : null }, { onSuccess: onDone })
  }
  return {
    busy, controls, ready, submit, task, setTask, instruction, setInstruction, withRemarks, setWithRemarks, forAgents, error: handOff.error,
    count: Object.keys(remarks).length,
    onKeyDown: (event: KeyboardEvent) => {
      // Same keys as the composer: Enter launches, Shift+Enter adds a line.
      if (!returnSends(event)) return
      event.preventDefault()
      submit()
    },
  }
}

/** Whose code is about to run here, and what of it speaks to agents. */
function Warnings({ pull, forAgents }: { pull: PullRequestDetailDto; forAgents: string[] }) {
  const t = useTranslate()
  return <>
    {pull.outsider ? <Banner tone="caution">{t('pulls.handoff.outsider', { author: pull.author ?? t('pulls.ghost') })}</Banner> : null}
    {forAgents.length > 0 ? (
      <Banner tone="caution">
        {t('pulls.handoff.agentFiles')}
        {forAgents.slice(0, NAMED).map((path) => <span key={path} className="block truncate font-mono text-xs leading-5" title={path}>{path}</span>)}
        {forAgents.length > NAMED ? <span className="block font-mono text-xs">+{forAgents.length - NAMED}</span> : null}
      </Banner>
    ) : null}
  </>
}

function Place({ pull }: { pull: PullRequestDetailDto }) {
  const t = useTranslate()
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
      <GitBranch size={12} className="shrink-0" />
      <span className="min-w-0 truncate">{t('pulls.handoff.place')} <span className="font-mono text-ink-soft">{pull.head.slice(0, 7)}</span></span>
    </p>
  )
}

function Handoff({ projectId, textarea, onDone, ...subject }: Subject & {
  projectId: string
  textarea: RefObject<HTMLTextAreaElement | null>
  onDone: () => void
}) {
  const t = useTranslate()
  const { pull } = subject
  const { busy, controls, ready, submit, task, setTask, instruction, setInstruction, withRemarks, setWithRemarks, forAgents, error, count, onKeyDown } = useHandoff(subject, projectId, textarea, onDone)
  return <>
    <Segmented fill label={t('pulls.handoff.task')} value={task} onChange={setTask} options={[
      { value: 'test', label: t('pulls.handoff.test'), text: t('pulls.handoff.test'), icon: <FlaskConical size={15} /> },
      { value: 'fix', label: t('pulls.handoff.fix'), text: t('pulls.handoff.fix'), icon: <Wrench size={15} /> },
    ]} />
    {controls}
    <Place pull={pull} />
    {task === 'fix' && count > 0 ? (
      <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
        <input type="checkbox" checked={withRemarks} disabled={busy} onChange={(event) => setWithRemarks(event.target.checked)} className="size-4 shrink-0 accent-[var(--sg-accent)]" />
        {t(count > 1 ? 'pulls.handoff.remarks.many' : 'pulls.handoff.remarks.one', { count })}
      </label>
    ) : null}
    <textarea ref={textarea} rows={2} value={instruction} disabled={busy} aria-label={t('board.launch.instruction')} placeholder={t('pulls.handoff.instruction')}
      onChange={(event) => setInstruction(event.target.value)} onKeyDown={onKeyDown} className={PHONE_TEXTAREA} />
    <Warnings pull={pull} forAgents={forAgents} />
    {error ? <Banner>{error.message}</Banner> : null}
    <Button size="sm" className="self-end" busy={busy} icon={<Play size={14} />} disabled={!ready} onClick={submit}>
      {t('board.launch.submit')}{busy ? null : <CornerDownLeft size={12} aria-hidden className="opacity-60" />}
    </Button>
  </>
}

/** The same on larger screens, in a window opened by the page's bar. */
export function HandoffWindow({ onClose, ...subject }: Subject & { onClose: () => void }) {
  const t = useTranslate()
  const { projectId, repo } = subject.pull
  if (projectId) return <HandoffForm {...subject} projectId={projectId} onClose={onClose} />
  return (
    <FormDialog open onOpenChange={onClose} title={t('pulls.handoff')} width="question">
      <p className="text-sm text-ink-soft">{t('pulls.handoff.noProject', { repo })}</p>
      <Link to="/projects/new" className={buttonClass({ variant: 'secondary', size: 'sm', className: 'self-start' })}>{t('pulls.guide.addProject')}</Link>
    </FormDialog>
  )
}

function HandoffForm({ projectId, onClose, ...subject }: Subject & { projectId: string; onClose: () => void }) {
  const t = useTranslate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const { busy, controls, ready, submit, task, setTask, instruction, setInstruction, withRemarks, setWithRemarks, forAgents, error, count, onKeyDown } = useHandoff(subject, projectId, textarea, onClose)
  return (
    // Nothing to lose but the instruction: a task or a model is picked again in one press.
    <FormDialog open onOpenChange={onClose} title={t('pulls.handoff')} submitLabel={t('board.launch.submit')} busy={busy} submitDisabled={!ready} dirty={instruction.trim() !== ''} onSubmit={submit}>
      {/* Read before anything is chosen: this code is about to run here. */}
      <Warnings pull={subject.pull} forAgents={forAgents} />
      <ChoiceList across label={t('pulls.handoff.task')} value={task} onChange={setTask} options={[
        { value: 'test', label: t('pulls.handoff.test'), icon: <FlaskConical size={16} /> },
        { value: 'fix', label: t('pulls.handoff.fix'), icon: <Wrench size={16} /> },
      ]} />
      {controls}
      {task === 'fix' && count > 0
        ? <CheckBox checked={withRemarks} disabled={busy} onChange={setWithRemarks}>{t(count > 1 ? 'pulls.handoff.remarks.many' : 'pulls.handoff.remarks.one', { count })}</CheckBox> : null}
      <div>
        <FieldLabel htmlFor="pull-instruction" optional={t('pulls.optional')}>{t('pulls.handoff.watch')}</FieldLabel>
        <TextArea id="pull-instruction" ref={textarea} rows={3} autoFocus value={instruction} disabled={busy} onChange={(event) => setInstruction(event.target.value)} onKeyDown={onKeyDown} />
      </div>
      <Place pull={subject.pull} />
      {error ? <Banner>{error.message}</Banner> : null}
    </FormDialog>
  )
}
