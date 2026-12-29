import { useState } from 'react'
import type { CommitDto, GitRepoStatusDto } from '@sillage/protocol'
import { useGitAction, useGitBranches } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { FormDialog } from '../../settings/SettingsKit'
import { CheckBox, Field, FieldLabel, Select } from '../../ui'
import { useGitPane } from './context'

/**
 * A new branch, from another one or from a commit. A refusal is said here, where the name is still to
 * be corrected.
 */
export function NewBranchDialog({ repo, from: commit = null, onClose }: {
  repo: GitRepoStatusDto
  /** It starts from this commit: nothing else to choose. */
  from?: CommitDto | null
  onClose: () => void
}) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const create = useGitAction<{ name: string; from?: string; checkout: boolean }>(scope, 'branches')
  const branches = useGitBranches(scope, commit === null)
  const [name, setName] = useState('')
  const [from, setFrom] = useState(repo.branch ?? 'HEAD')
  const [checkout, setCheckout] = useState(true)
  const wanted = name.trim()
  // A branch checked out nowhere, or not read yet, is still where one stands.
  const names = [...new Set([repo.branch ?? 'HEAD', ...(branches.data?.local ?? []).map((branch) => branch.name)])]

  const submit = () => {
    if (!wanted) return
    create.mutate(
      { name: wanted, from: commit?.hash ?? (from === 'HEAD' ? undefined : from), checkout },
      {
        onSuccess: () => {
          notify({ tone: 'positive', text: t('git.branches.created', { name: wanted }) })
          onClose()
        },
      },
    )
  }

  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} width="question" initialFocus="field"
      title={commit ? t('git.commits.branchHere.title', { hash: commit.shortHash }) : t('git.action.newBranch')}
      submitLabel={t('git.branches.create.submit')} busy={create.isPending} onSubmit={submit}
      missing={wanted ? null : { text: t('git.branches.create.needsName'), field: 'branch-name' }}>
      <Field name="branch-name" label={t('git.branches.create.name')} kind="code" className="font-mono" error={create.error ? create.error.message || t('git.action.failed') : undefined} placeholder={t('worktree.branch.placeholder')} value={name} onChange={(event) => { setName(event.target.value); create.reset() }} />
      {commit ? null : (
        <div>
          <FieldLabel>{t('git.branches.create.from')}</FieldLabel>
          <Select value={from} onChange={setFrom} options={names.map((value) => ({ value, label: value }))} />
        </div>
      )}
      <CheckBox checked={checkout} onChange={setCheckout}>{t('git.branches.create.checkout')}</CheckBox>
    </FormDialog>
  )
}
