import { BookOpen, CircleArrowUp, Download, File as FileIcon, FilePlus, FileTerminal, FileText, FolderX, GitBranch, Globe, Info, Search, Trash2, TriangleAlert, Undo2, Upload } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { SKILL_MAIN_FILE, skillDescriptionSchema, skillNameSchema, type LibrarySkillDetailDto } from '@sillage/protocol'
import type { RevealTarget } from '../../lib/editor-reveal'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { useRovingFocus } from '../../lib/roving-focus'
import { answers, ariaKeys } from '../../lib/shortcuts'
import { exportUrl, useSkillFile } from '../../lib/skill-library'
import { shortCommit } from '../../lib/skill-sources'
import { AgentIcon } from '../AgentIcon'
import { Markdown } from '../chat/Markdown'
import { CodeEditor, type CodeEditorHandle } from '../panel/CodeEditor'
import { ProjectMark } from '../ProjectMark'
import {
  BarPiece, Button, FieldError, FieldLabel, IconButton, InfoHint, Input, ListBones, LoadFailed, MenuItem, MenuSeparator, Page, PageBar, PageBody, PageNotice, Popover,
  SaveSay, Segmented, StateTile, Tag, TextArea, Tooltip, buttonClass, cx, useSaveState,
} from '../ui'
import type { useSkillPermissions } from './permissions'
import { skillHome, useSkillActions } from './SkillActions'
import { SkillFileWindows, useSkillFiles } from './SkillFiles'
import { useEditorRevision } from './use-editor-revision'
import type { SkillEditor } from './use-skill-editor'
import './skill-page.css'

const isText = (path: string) => /\.(md|markdown)$/i.test(path)
const isScript = (path: string) => /\.(sh|bash|zsh|fish|py|js|mjs|cjs|ts|rb|pl|ps1)$/i.test(path)

function fileIcon(path: string): ReactNode {
  if (path === SKILL_MAIN_FILE) return <BookOpen size={14} />
  if (isScript(path)) return <FileTerminal size={14} />
  return isText(path) || /\.(txt|json|ya?ml|toml|csv|html?|css|xml)$/i.test(path) ? <FileText size={14} /> : <FileIcon size={14} />
}

/** Where `$ARGUMENTS` or `$1` first stands in the instructions. */
function argumentsLine(body: string): RevealTarget | null {
  const lines = body.split('\n')
  for (const [index, line] of lines.entries()) {
    const found = /\$(?:ARGUMENTS\b|\d)/.exec(line)
    if (found) return { line: index + 1, column: found.index + 1, length: found[0].length }
  }
  return null
}

/**
 * A skill on larger screens: its files at the left, the one being read or written beside them, and one
 * Save for all of it. `SKILL.md` has its name and its description over its text.
 */
export function SkillPage({ skill, permissions, editor }: {
  skill: LibrarySkillDetailDto
  permissions: ReturnType<typeof useSkillPermissions>
  editor: SkillEditor
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { data: projects = [] } = useProjects()
  const home = skillHome(skill)
  const { canWrite, items, dialogs, review, remove, switching } = useSkillActions(skill, permissions, { dirty: editor.anyDirty, onDeleted: () => navigate(home) })
  const files = useSkillFiles(skill, editor)
  const [path, setPath] = useState<string>(SKILL_MAIN_FILE)
  // The one that was open may be gone: another tab, an agent.
  const open = skill.files.includes(path) ? path : SKILL_MAIN_FILE
  const [reveal, setReveal] = useState<RevealTarget | null>(null)
  const { state, forget } = useSaveState({ dirty: editor.anyDirty, busy: editor.savingAll, failed: editor.failure !== null })
  const project = projects.find((entry) => entry.id === skill.projectId)
  const place = skill.scope === 'global' ? t('instructions.tab.global') : project?.name ?? permissions.projectName(skill.projectId) ?? ''
  const { saveAll } = editor
  const savable = canWrite && editor.anyDirty && !(editor.dirty && !editor.valid)

  // The editor answers it by itself; this is for the rest of the page.
  useEffect(() => {
    if (!canWrite) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!answers(event, 'save')) return
      event.preventDefault()
      void saveAll()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const source = skill.origin ? skill.origin.sourceName ?? t('skills.editor.origin.removed') : null
  const gone = skill.problem === 'skill_missing'
  const bar = (
    <PageBar
      mark={<BookOpen size={20} />}
      context={<>
        <BarPiece to={home}>{t('skills.desk.title')}</BarPiece>
        <BarPiece icon={skill.scope === 'global' ? <Globe size={12} /> : project ? <ProjectMark project={project} size={12} /> : undefined}>{place}</BarPiece>
        {skill.origin ? <BarPiece wide secondary icon={<GitBranch size={12} />} label={t('skills.desk.fromCommit', { source: source!, path: skill.origin.path || '/', commit: shortCommit(skill.origin.commit) })}>{source}</BarPiece> : null}
      </>}
      belongs={t('skills.desk.title')}
      title={skill.name}
      hint={skill.enabled ? undefined : t('skills.editor.disabled')}
      badge={<>
        {skill.enabled ? null : <Tag>{t('skills.state.disabled')}</Tag>}
        {skill.locallyModified ? <Tag secondary>{t('skills.badge.modified')}</Tag> : null}
        {canWrite ? null : <Tooltip label={t('skills.editor.readonly')}><span tabIndex={0} className="flex rounded-sm"><Tag>{t('skills.desk.readOnly')}</Tag></span></Tooltip>}
      </>}
      keys={canWrite && editor.anyDirty ? [{ id: 'discard', icon: <Undo2 size={18} />, label: t('skills.editor.discard'), disabled: editor.savingAll, onSelect: () => { forget(); editor.discard() } }] : []}
      more={items(MenuItem, MenuSeparator)}
      primary={canWrite && !gone ? {
        icon: null, label: t('skills.editor.save'), variant: editor.anyDirty ? 'primary' : 'secondary', busy: editor.savingAll, disabled: !savable, onSelect: () => void saveAll(),
        data: { 'data-skill-save': '' },
      } : null}
    >
      <SaveSay state={state} className={state ? 'mr-2' : undefined} />
    </PageBar>
  )

  // Nothing is left to read: the page says so once, where its files were.
  if (gone) return (
    <Page>
      {bar}
      <PageBody>
        <StateTile alert icon={<FolderX size={22} />} title={t('skills.problem.skill_missing')} text={t('skills.desk.why.skill_missing')}
          action={canWrite ? <Button size="sm" variant="secondary" onClick={remove}>{t('skills.desk.gone.delete')}</Button> : undefined} />
      </PageBody>
      {dialogs}
    </Page>
  )

  const failure = editor.failure ?? switching.error?.message
  const described = skillDescriptionSchema.safeParse(editor.current.description).success
  const show = (next: string, target: RevealTarget | null = null) => { setPath(next); setReveal(target) }
  return (
    <Page>
      {bar}
      {failure ? <PageNotice tone="critical">{t('skills.desk.saveFailed', { error: failure })}</PageNotice> : null}
      {skill.problem ? (
        <PageNotice tone="critical" action={canWrite ? (
          <Button size="low" variant="secondary" busy={editor.update.isPending} onClick={() => {
            // A header without a description would be written for nothing: that is what is missing.
            if (skill.problem === 'skill_unreadable' && !described) { show(SKILL_MAIN_FILE); requestAnimationFrame(() => document.getElementsByName('skill-description')[0]?.focus()) } else editor.repair()
          }}>{t(skill.problem === 'skill_name_mismatch' ? 'skills.desk.align' : 'skills.desk.rewrite')}</Button>
        ) : undefined}>{t(`skills.desk.why.${skill.problem}`)}</PageNotice>
      ) : null}
      {skill.updateAvailable ? (
        <PageNotice icon={<CircleArrowUp size={16} aria-hidden="true" className="text-caution" />} action={<Button size="low" variant="secondary" onClick={review}>{t('skills.update.review')}</Button>}>
          {t('skills.update.available', { source: source ?? '' })}
        </PageNotice>
      ) : null}
      <div className="skill-frame">
        <div className="skill-work">
          <SkillFileList skill={skill} open={open} canWrite={canWrite} files={files} touched={(file) => file === SKILL_MAIN_FILE ? editor.dirty : file in editor.texts} onOpen={(next) => show(next)} />
          {open === SKILL_MAIN_FILE
            ? <MainDocument skill={skill} editor={editor} canWrite={canWrite} reveal={reveal} onRevealed={() => setReveal(null)} onShow={show} />
            : <FileDocument key={open} skill={skill} path={open} editor={editor} canWrite={canWrite} />}
        </div>
      </div>
      <SkillFileWindows files={files} onOpen={(next) => show(next)} onDeleted={(deleted) => { if (deleted === open) show(SKILL_MAIN_FILE) }} />
      {dialogs}
    </Page>
  )
}

function SkillFileList({ skill, open, canWrite, files, touched, onOpen }: {
  skill: LibrarySkillDetailDto
  open: string
  canWrite: boolean
  files: ReturnType<typeof useSkillFiles>
  touched: (path: string) => boolean
  onOpen: (path: string) => void
}) {
  const t = useTranslate()
  const list = useRovingFocus<HTMLUListElement>({ rows: '.skill-file' })
  const paths = [SKILL_MAIN_FILE, ...skill.files.filter((file) => file !== SKILL_MAIN_FILE)]
  return (
    <nav aria-label={t('skills.desk.files')} className="skill-files">
      <div className="skill-head">
        <span className="skill-files-title">{t('skills.files.title')}<InfoHint label={t('skills.files.title')}>{t('skills.files.description')}</InfoHint></span>
        {canWrite ? <>
          <IconButton size="sm" label={t('skills.desk.files.upload')} onClick={files.pick}><Upload size={16} /></IconButton>
          <IconButton size="sm" label={t('skills.files.new')} onClick={files.create}><FilePlus size={16} /></IconButton>
        </> : null}
      </div>
      <ul ref={list}>
        {paths.map((path) => {
          const cut = path.lastIndexOf('/') + 1
          return (
            <li key={path} className="skill-file" aria-current={path === open ? 'true' : undefined}>
              <button type="button" aria-current={path === open ? 'true' : undefined} onClick={() => onOpen(path)}>
                <span aria-hidden="true" className="shrink-0 text-ink-faint">{fileIcon(path)}</span>
                <span className="truncate" title={path}><span className="text-ink-faint">{path.slice(0, cut)}</span>{path.slice(cut)}</span>
                {touched(path) ? <span role="img" aria-label={t('skills.desk.files.touched')} className="skill-file-dot" /> : null}
              </button>
              {canWrite && path !== SKILL_MAIN_FILE ? (
                <IconButton size="sm" label={t('skills.desk.files.delete', { path })} className="skill-file-key" onClick={() => files.askDelete(path)}><Trash2 size={14} /></IconButton>
              ) : null}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

type View = 'write' | 'read'

/** What one reads or writes: its name, its size, how it is shown, and its search under that. */
function Document({ path, size, text, canWrite, view, onView, find, sheet }: {
  path: string
  /** Of what is shown, in bytes. */
  size: number | null
  /** Null for a file that is no text. */
  text: string | null
  canWrite: boolean
  view: View
  onView: (view: View) => void
  /** The editor's own search. */
  find: () => void
  /** The strip of that search goes here. */
  sheet: (findPlace: HTMLElement | null) => ReactNode
}) {
  const t = useTranslate()
  const [findPlace, setFindPlace] = useState<HTMLElement | null>(null)
  const readable = text !== null && isText(path)
  const editing = text !== null && !(readable && view === 'read')
  const finder = useRef(find)
  finder.current = find
  useEffect(() => {
    if (!editing) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!answers(event, 'find')) return
      event.preventDefault()
      finder.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editing])
  return (
    <section aria-label={path} className="skill-document">
      <div className="skill-head">
        <span className="min-w-0 truncate font-mono text-xs text-ink-soft" title={path}>{path}</span>
        {size === null ? null : <span className="shrink-0 text-xs text-ink-faint tabular-nums">{formatBytes(size)}</span>}
        <span className="flex-1" />
        {editing ? <IconButton size="sm" label={t('skills.desk.find')} title={undefined} aria-keyshortcuts={ariaKeys('find')} onClick={find}><Search size={16} /></IconButton> : null}
        {readable ? <Segmented<View> low tabs label={t('skills.desk.view')} value={view} onChange={onView}
          options={[{ value: 'write', label: t(canWrite ? 'skills.desk.write' : 'skills.desk.read') }, { value: 'read', label: t('skills.desk.preview') }]} /> : null}
      </div>
      <div ref={setFindPlace} className="contents" />
      <PageBody contentClassName="skill-body">
        {sheet(findPlace)}
      </PageBody>
    </section>
  )
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

function MainDocument({ skill, editor, canWrite, reveal, onRevealed, onShow }: {
  skill: LibrarySkillDetailDto
  editor: SkillEditor
  canWrite: boolean
  reveal: RevealTarget | null
  onRevealed: () => void
  onShow: (path: string, target?: RevealTarget | null) => void
}) {
  const t = useTranslate()
  const [view, setView] = useState<View>('write')
  const code = useRef<CodeEditorHandle>(null)
  const id = useId()
  const { current, draft, setDraft } = editor
  const wrongName = current.name !== '' && !skillNameSchema.safeParse(current.name).success
  const shown: View = reveal ? 'write' : view
  return (
    <Document path={SKILL_MAIN_FILE} size={bytesOf(current.body)} text={current.body} canWrite={canWrite} view={shown} onView={setView} find={() => code.current?.find()} sheet={(findPlace) => (
      <div className="desk-card skill-sheet">
        <div className="skill-props">
          <FieldLabel htmlFor={`${id}-name`}>{t('skills.desk.name')}</FieldLabel>
          <div className="min-w-0">
            <div className="skill-name">
              <div className="skill-name-field">
                <Input id={`${id}-name`} name="skill-name" kind="code" className="font-mono pointer-fine:text-13!" value={current.name} disabled={!canWrite} invalid={wrongName}
                  aria-describedby={wrongName ? `${id}-wrong` : undefined} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </div>
              <Tooltip label={t('skills.desk.call', { name: current.name })}>
                <span className="skill-call">
                  <AgentIcon agent="claude" size={14} /><AgentIcon agent="opencode" size={14} /><code>/{current.name}</code>
                  <AgentIcon agent="codex" size={14} /><code>${current.name}</code>
                </span>
              </Tooltip>
              {skill.compat.length > 0 ? <CompatNotes skill={skill} body={current.body} onShow={onShow} /> : null}
            </div>
            {wrongName ? <FieldError id={`${id}-wrong`}>{t('skills.desk.nameInvalid')}</FieldError> : null}
          </div>
          <FieldLabel htmlFor={`${id}-description`} hint={t('skills.desk.description.hint')}>{t('skills.field.description')}</FieldLabel>
          <TextArea id={`${id}-description`} name="skill-description" rows={2} maxLength={1024} className="resize-none field-sizing-content" value={current.description} disabled={!canWrite}
            invalid={canWrite && 'description' in draft && !current.description.trim()} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
        </div>
        {shown === 'read' ? <Preview text={current.body} /> : (
          <div className="skill-code">
            <CodeEditor
              key={editor.editor.revision}
              ref={code}
              initial={current.body}
              path={SKILL_MAIN_FILE}
              onChange={(body) => { editor.editor.track(body); setDraft((previous) => ({ ...previous, body })) }}
              onSave={() => void editor.saveAll()}
              sessionKey={`skill:${skill.id}:${SKILL_MAIN_FILE}`}
              revision={editor.editor.revision}
              onPosition={() => {}}
              readOnly={!canWrite}
              reveal={reveal}
              onRevealed={onRevealed}
              findPlace={findPlace}
            />
          </div>
        )}
      </div>
    )} />
  )
}

function FileDocument({ skill, path, editor, canWrite }: { skill: LibrarySkillDetailDto; path: string; editor: SkillEditor; canWrite: boolean }) {
  const t = useTranslate()
  const { data: file, error, refetch } = useSkillFile(skill.id, path)
  const [view, setView] = useState<View>('write')
  const code = useRef<CodeEditorHandle>(null)
  const draft = editor.texts[path]
  const revision = useEditorRevision(file?.content ?? null, draft)
  const text = draft ?? file?.content ?? null
  return (
    <Document path={path} size={text === null ? file?.size ?? null : bytesOf(text)} text={text} canWrite={canWrite} view={view} onView={setView} find={() => code.current?.find()} sheet={(findPlace) => (
      !file ? error ? <LoadFailed title={t('skills.desk.files.failed')} error={error} retry={refetch} /> : <ListBones rows={3} label={t('skills.files.loading')} />
        : text === null ? (
          <div className="desk-card">
            <StateTile icon={<FileIcon size={22} />} title={t('skills.desk.files.binary')} text={t('skills.desk.files.binaryText', { size: formatBytes(file.size) })}
              action={<a href={exportUrl(skill.id)} className={buttonClass({ size: 'sm', variant: 'secondary' })}><Download size={16} />{t('skills.action.export')}</a>} />
          </div>
        ) : (
          <div className="desk-card skill-sheet">
            {isText(path) && view === 'read' ? <Preview text={text} /> : (
              <div className="skill-code">
                <CodeEditor
                  key={revision.revision}
                  ref={code}
                  initial={text}
                  path={path}
                  onChange={(next) => { revision.track(next); editor.setText(path, next === file.content ? null : next) }}
                  onSave={() => void editor.saveAll()}
                  sessionKey={`skill:${skill.id}:${path}`}
                  revision={revision.revision}
                  onPosition={() => {}}
                  readOnly={!canWrite}
                  findPlace={findPlace}
                />
              </div>
            )}
          </div>
        )
    )} />
  )
}

function Preview({ text }: { text: string }) {
  const t = useTranslate()
  return <div role="group" aria-label={t('skills.desk.preview')} tabIndex={0} className="skill-preview">{text.trim() ? <Markdown text={text} /> : <StateTile icon={<FileText size={20} />} title={t('instructions.empty')} />}</div>
}

/** What the CLIs do differently with this skill: each one leads to where it comes from, when that is on the page. */
function CompatNotes({ skill, body, onShow }: { skill: LibrarySkillDetailDto; body: string; onShow: (path: string, target?: RevealTarget | null) => void }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const count = skill.compat.length
  const said = t(count > 1 ? 'skills.desk.gaps.other' : 'skills.desk.gaps.one', { count })
  return (
    <Popover open={open} onOpenChange={setOpen} side="bottom" align="end" label={t('skills.compat.title')} className="w-88 p-1"
      trigger={<button type="button" className="skill-gaps">{said}</button>}>
      <ul className="overflow-y-auto">
        {skill.compat.map((note) => {
          const line = note.code === 'codex_no_arguments' ? argumentsLine(body) : null
          const script = note.code === 'runs_scripts' ? skill.files.find((file) => file.startsWith('scripts/')) ?? skill.files.find(isScript) : undefined
          const go = line ? () => onShow(SKILL_MAIN_FILE, line) : script ? () => onShow(script) : null
          const words = <>
            {note.code === 'runs_scripts' ? <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-caution" /> : <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-faint" />}
            <span>{t(`skills.compat.${note.code}`, { field: note.field ?? '' })}</span>
          </>
          return (
            <li key={`${note.code}:${note.field ?? ''}`}>
              {go ? <button type="button" className="skill-gap hover:bg-surface-high" onClick={() => { setOpen(false); go() }}>{words}</button> : <p className={cx('skill-gap')}>{words}</p>}
            </li>
          )
        })}
      </ul>
    </Popover>
  )
}

