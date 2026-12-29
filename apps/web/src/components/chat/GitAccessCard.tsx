import { ExternalLink, KeyRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { GitAccessItem } from '../../lib/chat-fold'
import { tokenCreationUrl, tokenUsername, useResolveGitAccess } from '../../lib/git-credentials'
import { useTranslate } from '../../lib/i18n'
import { keptUnder, useKeeping } from '../../lib/kept-text'
import { Button, Field, PasswordField } from '../ui'
import { RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

/** What is typed in the card, not sent yet. */
interface Written {
  username: string
  token: string
}

/**
 * A git command of the agent failed for want of credentials (`request_git_access`): the person
 * pastes a token here, which goes into their Git access, as from the settings, and the agent is
 * told to retry. The forge's token page opens prefilled where Sillage knows it, so nobody has to
 * look up which scopes a push needs. Only the conversation's owner answers: the session's git
 * reads their Git access.
 */
export function GitAccessCard({ conversationId, item, canDecide }: { conversationId: string; item: GitAccessItem; canDecide: boolean }) {
  const t = useTranslate()
  const resolve = useResolveGitAccess(conversationId)
  const { answer, button, error } = useRequestAnswer<'added' | 'dismissed'>()
  const known = tokenUsername(item.host)
  const written = `gitAccess:${conversationId}:${item.id}`
  const [username, setUsername] = useState(() => keptUnder<Written>(written)?.username ?? known ?? '')
  const [token, setToken] = useState(() => keptUnder<Written>(written)?.token ?? '')
  const pending = item.status === 'pending'
  useKeeping(written, pending && (token || username !== (known ?? '')) ? { username, token } satisfies Written : undefined)
  const createUrl = tokenCreationUrl(item.host)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!token || !username.trim()) return
    void answer('added', async () => {
      await resolve.mutateAsync({ requestId: item.id, outcome: 'added', username: username.trim(), token })
      setToken('')
    })
  }

  return (
    <RequestCard
      data-git-access
      icon={KeyRound}
      title={t(pending ? (item.replace ? 'gitAccess.title.replace' : 'gitAccess.title') : 'gitAccess.titlePast', { host: item.host })}
      detail={<>
        {item.reason ? <p>{item.reason}</p> : null}
        {/* Next to what failed: where to get what is missing. */}
        {pending && canDecide && createUrl ? (
          <a href={createUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 self-start text-accent hover:underline" data-git-access-create>
            {t('gitAccess.create', { host: item.host })}
            <ExternalLink size={12} />
          </a>
        ) : null}
      </>}
      info={t('gitAccess.info')}
      pending={pending}
      canAnswer={canDecide}
      outcome={{ label: t(item.status === 'added' ? 'gitAccess.status.added' : 'request.status.declined'), positive: item.status === 'added' }}
      error={error}
    >
      {pending && canDecide ? (
        <form onSubmit={submit}>
          <div className="mt-3 flex flex-wrap items-start gap-3">
            {/* A forge Sillage does not know may want the account's own name with the token. */}
            {known === null ? (
              <div className="w-full sm:w-44">
                <Field label={t('gitCredentials.username.label')} kind="code" value={username} onChange={(event) => setUsername(event.target.value)} required />
              </div>
            ) : null}
            <div className="min-w-0 flex-1 basis-56">
              {/* Said where the secret is typed: the first thing one wonders. */}
              <PasswordField label={t('gitCredentials.token.label')} hint={t('request.private')} value={token} onChange={(event) => setToken(event.target.value)}
                // The browser password manager has nothing to save here.
                autoComplete="off" required data-git-access-token />
            </div>
          </div>
          <RequestActions>
            <Button type="submit" size="sm" {...button('added')} data-git-access-save>{t('gitAccess.save')}</Button>
            <Button type="button" size="sm" variant="danger" {...button('dismissed')} onClick={() => void answer('dismissed', () => resolve.mutateAsync({ requestId: item.id, outcome: 'dismissed' }))} data-git-access-decline>
              {t('request.decline')}
            </Button>
          </RequestActions>
        </form>
      ) : null}
    </RequestCard>
  )
}
