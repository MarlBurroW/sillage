import { CornerLeftUp, Folder, FolderGit2, FolderPlus, FolderSearch, GitBranch, Globe, KeyRound, LoaderCircle, Lock, TriangleAlert } from 'lucide-react'
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { newConversationPath, type GitRepoDto, type ProjectDto } from '@sillage/protocol'
import { NewProjectFolders } from '../../components/ProjectFolders'
import { FoundList, type Found } from '../../components/start/FoundList'
import { Pills } from '../../components/start/Pills'
import { FolderKey, InlineField, LinksKey, ProjectChoiceKeys } from '../../components/start/project-parts'
import { StartNote, StartStage } from '../../components/start/StartStage'
import { Button, Page, PageBar, Tooltip, buttonClass, cx, useFinePointer } from '../../components/ui'
import { fieldAttributes } from '../../lib/field-kind'
import { giveFocus } from '../../lib/focus-ring'
import { useGitRepos } from '../../lib/git-credentials'
import { homeRelativePath } from '../../lib/home-path'
import { translateError, useTranslate, type MessageKey } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import {
  useCloneProject, useExistingFolderProject, useNewFolderProject, useParentFolder, useProjectChoices, useSampleProject,
  type ProjectChoices,
} from '../../lib/new-project'
import { useProjects } from '../../lib/projects'
import { useProjectsDirSuggestion } from '../../lib/projects-dir'
import { bareFolder, folderName, isRepoAddress, separatorOf } from '../../lib/typed-path'
import { useFolderSearch, useFolderTaken } from './use-folder-search'
import type { NewProject } from './use-new-project'

/** What the field asks for one source, and what it has to say. */
interface Asked {
  /** The first line of the field: what it asks, or what will be made. */
  words: ReactNode
  /** The second one, up to the button. */
  line: ReactNode
  /** First in the quiet row. */
  lead?: ReactNode
  /** What the button does, in its words. */
  action: string
  /** What is still missing, said by the button. */
  lack: MessageKey | null
  busy: boolean
  submit: () => void
  /** Enter with something still missing: takes what the list proposes first. */
  complete?: (() => void) | undefined
  notes: ReactNode
  found?: ReactNode
  /** How far a clone is, as a line at the foot of the field. */
  percent?: number | null
}

interface Shared {
  choices: ProjectChoices
  parentDir: string
  field: RefObject<HTMLInputElement | null>
  /** The projects one sees, by their folder. */
  known: ReadonlyMap<string, ProjectDto>
  /** « ~/projects » and its key, before the name of the folder to come. */
  where: ReactNode
  /** A path as people read it. */
  short: (path: string) => string
  /** A folder that is already there, to open as it stands. */
  asIs: (path: string, name?: string) => void
}

/**
 * A project to create, where a conversation is written: one question, where it comes from, and one
 * field that ends on the button. Its first conversation then opens with its own field at the same place.
 */
export function DeskNewProject({ page }: { page: NewProject }) {
  const t = useTranslate()
  const { source, sources, setSource, full } = page
  const { data: instance } = useInstance()
  const { data: projects } = useProjects()
  const choices = useProjectChoices(source)
  const [parentDir, setParentDir] = useParentFolder(source, useProjectsDirSuggestion())
  const field = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const short = (path: string) => homeRelativePath(path, instance?.homeDir)
  const shared: Shared = {
    choices, parentDir, field, short,
    known: new Map((projects ?? []).map((project) => [project.workspacePath, project])),
    where: <FolderKey label={t('projects.create.parentDir')} detail={t('start.new.parent.detail')} text={parentDir ? short(parentDir) : t('start.new.lack.parent')} path={parentDir} mayCome onPick={setParentDir} />,
    asIs: (path, name) => {
      existing.open(path, name)
      setSource('existing')
    },
  }
  // All four hold what was typed in them: the wrong source is one press away from the right one.
  const existing = useExistingFolder(shared, source === 'existing')
  const asked: Record<typeof source, Asked> = {
    new: useNewFolder(shared, source === 'new'),
    existing,
    clone: useClone(shared, source === 'clone'),
    sample: useSample(shared),
  }
  const { words, line, lead, action, lack, busy, submit, complete, notes, found, percent } = asked[source]

  // Chosen with the pointer, one goes on typing: the field that comes takes the caret the last one
  // had. With the keyboard, the arrows are still on their way through the sources. Under a finger,
  // only a field one was already in: its keyboard would come up over the page as it opens.
  const fine = useFinePointer()
  const writing = useRef(false)
  const choose = (next: typeof source) => {
    writing.current = document.activeElement === field.current
    setSource(next)
  }
  useLayoutEffect(() => {
    if ((fine || writing.current) && document.activeElement === document.body) giveFocus(field.current ?? frame.current?.querySelector<HTMLElement>('button[type=submit]'), { still: true })
  // The source alone calls for it: a mouse plugged in is no reason to take the focus.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!lack) submit()
    else if (complete) complete()
    else giveFocus(field.current, { still: true })
  }
  const simple = !full

  return (
    <Page>
      <PageBar mark={<FolderPlus size={20} />} context={t('start.new.context')} title={t('projects.create.title')} hint={t('projects.create.description')} />
      <StartStage
        data-new-project={source}
        question={t(`start.new.question.${source}`)}
        choices={simple ? (
          <p className="start-simple">
            <Folder size={16} aria-hidden="true" />
            <span>{parentDir ? t('projects.create.simple.where', { path: short(parentDir) }) : null}</span>
            <button type="button" onClick={page.open} data-project-more="" className="start-choice">{t('projects.create.more')}</button>
          </p>
        ) : (
          <Pills label={t('projects.create.mode')} value={source} onChange={choose}
            pills={sources.map(({ value, label, hint, Icon }) => ({ value, label, mark: <Icon size={16} />, facts: value === 'sample' ? [hint, t('start.new.sample.remove')] : [hint] }))} />
        )}
        // Sentences last, as on every page one starts from: what they say of a folder must not move it
        // from under the pointer that chooses it.
        under={<>
          {found}
          <div className="start-notes">{notes}</div>
        </>}
      >
        <form onSubmit={onSubmit} autoComplete="off" onKeyDown={(event: KeyboardEvent) => {
          // In the list from the field, and from the field alone: the others have nothing under them.
          if (event.key !== 'ArrowDown' || event.target !== field.current) return
          const at = document.querySelector<HTMLElement>('.start-found [aria-selected=true]') ?? document.querySelector<HTMLElement>('.start-found [role=option]')
          if (!at) return
          event.preventDefault()
          giveFocus(at)
        }}>
          <div ref={frame} className="sg-composer-frame composer-frame start-frame">
            <Fragment key={source}>{words}</Fragment>
            <div className="composer-line">
              {simple ? null : line}
              <span className="flex-1" />
              <Tooltip label={lack ? t(lack) : action} disabled={!lack || busy}>
                {/* It stands down without being out of reach: a press says where to go on. */}
                <span onClick={() => { if (lack) giveFocus(field.current, { still: true }) }}>
                  <Button type="submit" size="sm" busy={busy} aria-disabled={lack ? true : undefined} aria-label={lack ? `${action}, ${t(lack)}` : undefined}>{action}</Button>
                </span>
              </Tooltip>
            </div>
            {percent === undefined ? null : <span aria-hidden="true" className="start-progress" style={{ width: `${percent ?? 5}%` }} />}
          </div>
        </form>
        {simple ? null : (
          <div className="start-row" data-start-row="">
            {lead}
            <ProjectChoiceKeys choices={choices} instructions={source !== 'sample'} />
            <div className="start-row-ends">
              <NewProjectFolders paths={choices.folderPaths} onChange={choices.setFolderPaths} initialPath={parentDir} trigger={<LinksKey count={choices.folderPaths.length} />} />
            </div>
          </div>
        )}
      </StartStage>
    </Page>
  )
}

/** A folder to come. */
function useNewFolder({ choices, parentDir, field, known, where, short, asIs }: Shared, on: boolean): Asked {
  const t = useTranslate()
  const folder = useNewFolderProject({ parentDir, choices })
  const { name, directory, preview, parent, nested } = folder
  const taken = useFolderTaken(parent, directory, on)
  const own = taken ? known.get(taken.path) : undefined
  return {
    words: <MainField ref={field} label={t('start.new.name')} value={name} onChange={folder.applyName} placeholder={t('projects.create.name.placeholder')} readOnly={folder.pending} autoCorrect="off" />,
    line: <>
      {where}
      <span aria-hidden="true" className="start-slash">/</span>
      <InlineField label={t('projects.create.directory')} detail={t('start.new.directory.detail')} code value={directory} onChange={folder.setDirectory} placeholder={t('start.new.directory')} />
    </>,
    action: t('projects.create.submit'),
    lack: !name.trim() ? 'start.new.lack.name' : !parent ? 'start.new.lack.parent' : !directory.trim() ? 'start.new.lack.directory' : taken ? 'start.new.lack.taken' : null,
    busy: folder.pending,
    submit: folder.submit,
    notes: <>
      {taken ? <TakenNote path={short(taken.path)} project={own} onAsIs={() => asIs(taken.path, name)} />
        : nested ? <StartNote caution role="status" icon={<TriangleAlert size={14} />} action={<Button size="low" variant="secondary" onClick={() => asIs(parent, name)}>{t('projects.create.nested.useExisting')}</Button>}>
          {t(`projects.create.nested.${nested}`, { parent: folder.parentName })}
        </StartNote> : null}
      <Refused said={preview || name ? folder.error : null} />
    </>,
  }
}

/** A folder that is there already, found while its path is typed. */
function useExistingFolder({ choices, field, known, short }: Shared, on: boolean): Asked & { open: (path: string, name?: string) => void } {
  const t = useTranslate()
  const suggestion = useProjectsDirSuggestion()
  const create = useExistingFolderProject(choices)
  // Until something is typed, the folder where projects are: its own children are what one looks for.
  const [typed, setTyped] = useState<string | null>(null)
  const [name, setName] = useState('')
  const list = useId()
  const text = typed ?? (suggestion ? short(suggestion) + separatorOf(suggestion) : '')
  const { path, folder, missing, matches, listed, error } = useFolderSearch(text, on)
  const chosen = typed !== null && !missing && bareFolder(path) ? bareFolder(path) : null
  const project = chosen ? known.get(chosen) : undefined
  const type = (next: string) => {
    setTyped(next)
    if (create.error) create.reset()
  }
  const into = (next: string) => type(short(next) + separatorOf(next))
  const items: Found[] = matches.map((entry) => ({
    key: entry.path,
    icon: !entry.readable ? <Lock size={16} aria-hidden="true" /> : entry.isGitRepo ? <FolderGit2 size={16} aria-hidden="true" /> : <Folder size={16} aria-hidden="true" />,
    name: entry.name,
    end: <span className="start-found-end">{known.has(entry.path) ? t('start.new.known', { name: known.get(entry.path)!.name }) : entry.isGitRepo ? t('start.new.git') : null}</span>,
    selected: entry.path === chosen,
    onPick: () => {
      type(short(entry.path))
      giveFocus(field.current, { still: true })
    },
    onInto: () => into(entry.path),
  }))
  const parent = listed?.parent
  if (parent && items.length) items.unshift({
    key: '..', icon: <CornerLeftUp size={16} aria-hidden="true" />, name: t('start.new.up'), quiet: true,
    onPick: () => {
      into(parent)
      giveFocus(field.current, { still: true })
    },
  })
  return {
    open: (next, own) => {
      setTyped(short(next))
      if (own?.trim()) setName(own.trim())
    },
    words: <MainField ref={field} code label={t('projects.create.workspacePath')} value={text} onChange={type} placeholder={t('projects.create.workspacePath.placeholder')} readOnly={create.pending}
      list={{ id: list, open: items.length > 0 }} />,
    line: <>
      <FolderKey icon={<FolderSearch size={14} />} label={t('start.new.browse')} detail={t('start.new.browse.detail')} text={t('start.new.browse')} path={chosen ?? suggestion} onPick={(next) => type(short(next))} />
      <InlineField label={t('start.new.name')} shown={t('start.new.name.short')} detail={t('start.new.name.detail')} value={name} onChange={setName} placeholder={chosen ? folderName(chosen) : t('start.new.name.fromFolder')} />
    </>,
    action: t('projects.create.submit'),
    lack: chosen ? null : 'start.new.lack.folder',
    busy: create.pending,
    submit: () => { if (chosen) create.submit(name.trim() || folderName(chosen), chosen) },
    complete: missing && matches[0] ? () => type(short(matches[0]!.path)) : undefined,
    notes: <>
      {project ? <TakenNote path={short(project.workspacePath)} project={project} />
        : missing && matches.length === 0 ? <StartNote caution role="status" icon={<TriangleAlert size={14} />}>{t('start.new.missing', { path: short(path) })}</StartNote>
        : error && typed !== null ? <StartNote caution role="status" icon={<TriangleAlert size={14} />}>{error}</StartNote>
        : chosen && folder && !folder.isGitRepo ? <StartNote icon={<GitBranch size={14} />}>{t('start.new.noGit')}</StartNote> : null}
      <Refused said={create.error} />
    </>,
    found: items.length ? (
      <FoundList id={list} field={field} label={t('start.new.folders', { path: listed ? short(listed.path) : '' })} items={items}
        onOut={parent ? () => into(parent) : undefined} foot={listed?.truncated ? t('directoryPicker.truncated') : null} />
    ) : null,
  }
}

/** A repository to copy first: how far it is shows in the field, where its address was asked. */
function useClone({ choices, parentDir, field, known, where, short, asIs }: Shared, on: boolean): Asked {
  const t = useTranslate()
  const navigate = useNavigate()
  const clone = useCloneProject({ parentDir, choices })
  const { url, name, directory, job, targetHost, hasGitHub, missingCredential } = clone
  const list = useId()
  const searching = hasGitHub && !isRepoAddress(url)
  const { data, isFetching } = useGitRepos(url.trim(), on && searching)
  const repos = searching ? data?.repos ?? [] : []
  const parent = bareFolder(parentDir)
  const taken = useFolderTaken(parent, directory, on)
  const running = clone.pending || job?.status === 'running'
  const pick = (repo: GitRepoDto) => {
    clone.applyRepo(repo)
    giveFocus(field.current, { still: true })
  }
  // Landed: its first conversation, unless one is looking at another source by then.
  const landed = on && job?.status === 'done' ? job.projectId : null
  useEffect(() => { if (landed) navigate(newConversationPath(landed)) }, [landed, navigate])

  return {
    words: <MainField ref={field} code label={t('start.new.repo')} value={url} onChange={clone.applyUrl} placeholder={t(hasGitHub ? 'start.new.repo.github' : 'start.new.repo.any')} readOnly={running}
      list={hasGitHub ? { id: list, open: repos.length > 0 } : undefined} />,
    line: running ? (
      <span role="status" className="start-said tabular-nums">
        <LoaderCircle size={14} aria-hidden="true" className="text-accent motion-safe:animate-spin" />
        <span className="truncate">{[job?.phase || t('clone.phase.starting'), job?.percent == null ? null : `${job.percent} %`].filter(Boolean).join(', ')}</span>
      </span>
    ) : <>
      {where}
      <span aria-hidden="true" className="start-slash">/</span>
      <InlineField label={t('clone.directory')} detail={t('start.new.directory.detail.repo')} code value={directory} onChange={clone.setDirectory} placeholder={t('start.new.directory')} />
    </>,
    lead: <InlineField label={t('start.new.name')} shown={t('start.new.name.short')} detail={t('start.new.name.detail.repo')} value={name} onChange={clone.setName} placeholder={t('start.new.name.fromRepo')} />,
    action: t('clone.submit'),
    lack: !url.trim() || (searching && repos.length > 0) ? 'start.new.lack.repo' : !parent ? 'start.new.lack.parent' : !directory.trim() ? 'start.new.lack.directory' : !name.trim() ? 'start.new.lack.name' : taken ? 'start.new.lack.taken' : null,
    busy: running,
    submit: clone.submit,
    complete: searching && url.trim() && repos[0] ? () => pick(repos[0]!) : undefined,
    percent: running ? job?.percent ?? null : undefined,
    notes: running ? null : <>
      {taken ? <TakenNote path={short(taken.path)} project={known.get(taken.path)} onAsIs={() => asIs(taken.path, name)} /> : null}
      {job?.error ? (
        <StartNote caution role="alert" icon={<TriangleAlert size={14} />}
          // The one refusal that is fixed one press away.
          action={job.error.code === 'clone_auth_failed' ? <GitAccess /> : undefined}>{translateError(job.error.code, job.error.message)}</StartNote>
      ) : missingCredential ? (
        <StartNote icon={<KeyRound size={14} />} action={<GitAccess />}>{targetHost ? t('clone.private.notice.host', { host: targetHost }) : t('clone.private.notice')}</StartNote>
      ) : searching && url.trim() && !repos.length ? <StartNote role="status">{t(isFetching ? 'clone.repo.loading' : 'clone.repo.noMatch')}</StartNote> : null}
      <Refused said={clone.error} />
    </>,
    found: repos.length && !running ? (
      <FoundList id={list} field={field} label={t('clone.repo.listAria')} foot={data?.truncated ? t('clone.repo.truncated') : null}
        items={repos.map((repo) => ({
          key: repo.fullName,
          icon: repo.isPrivate ? <Lock size={16} aria-hidden="true" /> : <Globe size={16} aria-hidden="true" />,
          name: repo.fullName,
          about: repo.description,
          onPick: () => pick(repo),
        }))} />
    ) : null,
  }
}

/** The project to try things on: only where it goes is asked. */
function useSample({ choices, parentDir, where }: Shared): Asked {
  const t = useTranslate()
  const sample = useSampleProject({ parentDir, choices })
  return {
    words: <p className="start-words">{t('start.new.sample')}</p>,
    line: where,
    action: t('projects.create.sample.create'),
    lack: parentDir ? null : 'start.new.lack.parent',
    busy: sample.pending,
    submit: sample.submit,
    notes: <Refused said={sample.error} />,
  }
}

/** A folder that is already there: opened as it stands, or the project it is. */
function TakenNote({ path, project, onAsIs }: { path: string; project: ProjectDto | undefined; onAsIs?: () => void }) {
  const t = useTranslate()
  return (
    <StartNote caution role="status" icon={<TriangleAlert size={14} />} action={project
      ? <Link to={newConversationPath(project.id)} className={buttonClass({ size: 'low', variant: 'secondary' })}>{t('start.new.open', { name: project.name })}</Link>
      : onAsIs ? <Button size="low" variant="secondary" onClick={onAsIs}>{t('projects.create.nested.useExisting')}</Button> : undefined}>
      {project ? t('start.new.taken.project', { path, name: project.name }) : t('start.new.taken', { path })}
    </StartNote>
  )
}

function GitAccess() {
  const t = useTranslate()
  return <Link to="/settings/git" className={buttonClass({ size: 'low', variant: 'secondary' })}>{t('clone.private.link')}</Link>
}

/** The server's own words. */
function Refused({ said }: { said: string | null }) {
  return said ? <StartNote caution role="alert" icon={<TriangleAlert size={14} />}>{said}</StartNote> : null
}

/** The first line of the field: a name, a path, an address. */
function MainField({ label, code = false, list, onChange, ...props }: Omit<ComponentPropsWithRef<'input'>, 'onChange' | 'list'> & {
  label: string
  /** A path or an address: kept as typed. */
  code?: boolean
  /** The list under the field that it fills. */
  list?: { id: string; open: boolean } | undefined
  onChange: (value: string) => void
}) {
  // Nothing else is asked first: one writes at once. On a screen one touches, it would raise the keyboard.
  const fine = useFinePointer()
  return (
    <input
      {...fieldAttributes(code ? 'code' : 'prose')}
      {...props}
      type="text"
      autoFocus={fine}
      autoComplete="off"
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
      data-start-field=""
      className={cx('start-words', code && 'font-mono')}
      {...(list ? { role: 'combobox', 'aria-expanded': list.open, 'aria-controls': list.id, 'aria-autocomplete': 'list' as const } : {})}
    />
  )
}
