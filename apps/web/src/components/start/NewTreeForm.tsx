import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useKeptText } from '../../lib/kept-text'
import { Banner, Button, Field } from '../ui'

/** Made at once: a name or a branch Git refuses is said here. A card proposes its own. */
export function NewTreeForm({ draftKey: key, suggested = '', currentBranch, createTree, done, back }: {
  draftKey: string
  suggested?: string
  currentBranch: string | null
  createTree: (name: string, baseRef: string) => Promise<void>
  done: () => void
  back?: () => void
}) {
  const t = useTranslate()
  const [name, setName, forgetName] = useKeptText(`tree:${key}`, suggested)
  const [baseRef, setBaseRef, forgetBase] = useKeptText(`tree-base:${key}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    createTree(name.trim(), baseRef.trim()).then(() => {
      forgetName()
      forgetBase()
      done()
    }, (failure: unknown) => {
      setBusy(false)
      setError(failure instanceof Error ? failure.message : String(failure))
    })
  }
  return (
    <form className="contents" onSubmit={(event) => { event.preventDefault(); create() }}>
      <Field label={t('worktree.branch.label')} kind="code" value={name} autoFocus disabled={busy}
        onChange={event => { setError(null); setName(event.target.value) }}
        placeholder={t('worktree.branch.placeholder')} hint={t('worktree.branch.hint')} className="font-mono" />
      <Field label={t('worktree.branch.from')} kind="code" value={baseRef} disabled={busy}
        onChange={event => { setError(null); setBaseRef(event.target.value) }}
        placeholder={currentBranch ?? 'HEAD'} className="font-mono" />
      {error ? <Banner>{error}</Banner> : null}
      <div className="flex justify-end gap-2">
        {back ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={back}>{t('common.back')}</Button> : null}
        <Button type="submit" size="sm" disabled={!name.trim()} busy={busy}>{t('worktree.create.action')}</Button>
      </div>
    </form>
  )
}
