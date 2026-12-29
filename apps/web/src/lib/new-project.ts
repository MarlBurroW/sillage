import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { newConversationPath, parseRemoteUrl, slugifyProjectName, type GitRepoDto, type ProjectDto } from '@sillage/protocol'
import { instructionsModeField, useInstructionsModeChoice } from '../components/instructions/mode-choice'
import { ApiRequestError, api } from './api'
import { useCarriedState } from './carried-state'
import { useLooksLikeProject } from './fs'
import { GITHUB_HOST, useGitCredentials } from './git-credentials'
import { useCloneJob, useCreateProject, useStartClone, type CreateProjectInput } from './projects'
import { queryKeys } from './query-keys'
import { bareFolder, folderName } from './typed-path'

/**
 * How a project is made, whatever the page that asks: a phone has a form for each source, larger
 * screens one field for the four (`routes/new-project`). Each source is a hook that holds what was
 * typed and knows how to send it; what they all ask comes from the page, which may keep it from one
 * source to the next.
 */

export const PROJECT_SOURCES = ['new', 'existing', 'clone', 'sample'] as const
export type ProjectSource = (typeof PROJECT_SOURCES)[number]
export const isProjectSource = (value: string | null): value is ProjectSource => PROJECT_SOURCES.includes(value as ProjectSource)

export type ProjectVisibility = 'private' | 'shared'

/**
 * What every source asks: who sees the project, where its instructions live, its linked folders.
 * What was given goes from one layout to the other for the `source` on screen.
 */
export function useProjectChoices(source: ProjectSource) {
  const [folderPaths, setFolderPaths] = useCarriedState<string[]>(`project.folders:${source}`, [])
  const [visibility, setVisibility] = useCarriedState<ProjectVisibility>(`project.visibility:${source}`, 'private')
  const [instructionsMode, setInstructionsMode] = useInstructionsModeChoice(source)
  return { folderPaths, setFolderPaths, visibility, setVisibility, instructionsMode, setInstructionsMode }
}
export type ProjectChoices = ReturnType<typeof useProjectChoices>

/** The folder that will hold it. Proposed once it is known, and only to an empty field: never over what was typed. */
export function useParentFolder(source: ProjectSource, proposed: string | null | undefined): [string, (path: string) => void] {
  const [parentDir, setParentDir] = useCarriedState(`project.parent:${source}`, '')
  useEffect(() => {
    if (proposed) setParentDir((current) => current || proposed)
  }, [proposed, setParentDir])
  return [parentDir, setParentDir]
}

const said = (error: unknown) => (error instanceof ApiRequestError ? error.message : null)

/** Creates it, then opens its first conversation. */
function useCreateAndOpen() {
  const create = useCreateProject()
  const navigate = useNavigate()
  return {
    create: (input: CreateProjectInput) => create.mutate(input, { onSuccess: (project) => navigate(newConversationPath(project.id)) }),
    pending: create.isPending,
    error: said(create.error),
    reset: create.reset,
  }
}

/** A folder to come, named after the project until someone names it otherwise. */
export function useNewFolderProject({ parentDir, choices, onCreate }: {
  parentDir: string
  choices: ProjectChoices
  onCreate?: (input: CreateProjectInput) => void
}) {
  const creation = useCreateAndOpen()
  const [name, setName] = useCarriedState('project.new.name', '')
  const [directory, setDirectory] = useCarriedState('project.new.directory', '')
  const parent = bareFolder(parentDir)
  // Pointing "Projects folder" at the project itself creates `devtools/devtools`: the usual
  // mistake when someone adds an existing project without switching to "Existing folder".
  const parentIsProject = useLooksLikeProject(parent)
  const parentName = folderName(parent)
  const sameName = Boolean(parentName) && parentName.toLowerCase() === directory.trim().toLowerCase()
  const preview = parent && directory.trim() ? `${parent}/${directory.trim()}` : null

  return {
    name,
    directory,
    setDirectory,
    parent,
    parentName,
    /** The folder it will be, once both halves are known. */
    preview,
    nested: preview && (parentIsProject || sameName) ? (parentIsProject ? 'project' as const : 'sameName' as const) : null,
    applyName: (next: string) => {
      if (directory === slugifyProjectName(name)) setDirectory(slugifyProjectName(next))
      setName(next)
    },
    submit: () => {
      const input = { name: name.trim(), parentDir, directory: directory.trim(), folderPaths: choices.folderPaths, visibility: choices.visibility, ...instructionsModeField(choices.instructionsMode) }
      if (onCreate) onCreate(input)
      else creation.create(input)
    },
    pending: creation.pending,
    error: creation.error,
    reset: creation.reset,
  }
}

/** A folder that is already there, anywhere on the machine: nothing is created on the disk. */
export function useExistingFolderProject(choices: ProjectChoices) {
  const creation = useCreateAndOpen()
  return {
    submit: (name: string, workspacePath: string) => creation.create({
      name: name.trim(), workspacePath, folderPaths: choices.folderPaths, visibility: choices.visibility, ...instructionsModeField(choices.instructionsMode),
    }),
    pending: creation.pending,
    error: creation.error,
    reset: creation.reset,
  }
}

/**
 * Directory name Git would choose for the URL, empty until valid. Remains editable because
 * same-named repositories from different owners cannot share a parent directory; users decide
 * rather than Sillage silently renaming.
 */
const directoryFromUrl = (url: string) => parseRemoteUrl(url)?.repo ?? ''

/** A remote repository, copied here first. It goes on without this page, which only watches it. */
export function useCloneProject({ parentDir, choices }: { parentDir: string; choices: ProjectChoices }) {
  const { data: credentials } = useGitCredentials()
  const savedHosts = credentials?.credentials.map((entry) => entry.host) ?? []
  const [url, setUrl] = useCarriedState('project.clone.url', '')
  const [name, setName] = useCarriedState('project.clone.name', '')
  const [directory, setDirectory] = useCarriedState('project.clone.directory', '')
  const [jobId, setJobId] = useCarriedState<string | null>('project.clone.job', null)
  const startClone = useStartClone()
  const { data: job } = useCloneJob(jobId)

  /**
   * Target host once input resembles a URL, warning before submission when private repositories
   * lack access. Public repositories need no token, so warnings never block or claim to know
   * privacy before trying.
   */
  const targetHost = parseRemoteUrl(url)?.host ?? null

  return {
    url,
    name,
    setName,
    directory,
    setDirectory,
    /** Both derived fields follow URL until manually edited. */
    applyUrl: (next: string) => {
      const derived = directoryFromUrl(next)
      if (directory === directoryFromUrl(url)) setDirectory(derived)
      if (name === directoryFromUrl(url)) setName(derived)
      setUrl(next)
    },
    applyRepo: (repo: GitRepoDto) => {
      setUrl(repo.cloneUrl)
      setDirectory(repo.name)
      setName(repo.name)
    },
    targetHost,
    hasGitHub: savedHosts.includes(GITHUB_HOST),
    missingCredential: targetHost ? !savedHosts.includes(targetHost) : savedHosts.length === 0,
    submit: () => startClone.mutate(
      { url: url.trim(), name: name.trim(), parentDir, directory: directory.trim(), folderPaths: choices.folderPaths, visibility: choices.visibility, ...instructionsModeField(choices.instructionsMode) },
      { onSuccess: (created) => setJobId(created.id) },
    ),
    job,
    pending: startClone.isPending,
    error: said(startClone.error),
  }
}

/** The trial project: a small repository Sillage writes itself, with tests that fail on purpose. */
export function useSampleProject({ parentDir, choices }: { parentDir: string; choices: ProjectChoices }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: () => api.post<ProjectDto>('/api/projects/sample', { parentDir, folderPaths: choices.folderPaths, visibility: choices.visibility }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.root() })
      navigate(newConversationPath(project.id))
    },
  })
  return { submit: () => create.mutate(), pending: create.isPending, error: create.error ? said(create.error) ?? String(create.error) : null }
}
