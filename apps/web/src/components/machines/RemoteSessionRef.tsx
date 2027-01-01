import { sessionReference } from '@sillage/protocol'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { referenceAgents } from '../../lib/machine-activity'
import { useRemoteReferences } from '../../lib/machine-follow'
import { Tooltip } from '../ui/Tooltip'
import { RemoteAgentIcon } from './RemoteAgent'

export function RemoteSessionRef({ id }: { id: string }) {
  const { scope, sessions, loading } = useRemoteReferences(true)
  const t = useTranslate()
  const session = sessions?.get(id)
  if (!scope || !session || session.projectId !== scope.projectId) return (
    <span className="sg-session-unavailable" title={sessionReference(id)}>
      {t(loading ? 'sessionRef.loading' : 'sessionRef.unavailable')}
    </span>
  )
  const host = t('machines.projectOn', { name: scope.project, machine: scope.device })
  return <span className="sg-session-ref" data-session-reference={id}>
    <Tooltip label={host}>
      <Link to={scope.root + '/c/' + id} className="sg-session-link" aria-label={session.title + ' · ' + host}>
        <RemoteAgentIcon agent={session.agent} names={referenceAgents(session)} /><span>{session.title}</span>
      </Link>
    </Tooltip>
  </span>
}
