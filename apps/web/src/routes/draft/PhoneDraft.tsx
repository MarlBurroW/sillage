import { EyeOff } from 'lucide-react'
import { AgentInstallProgress } from '../../components/AgentInstallProgress'
import { AccountGlance } from '../../components/chat/AccountChoice'
import { AgentCauseLink } from '../../components/chat/AgentFailure'
import { Composer } from '../../components/chat/Composer'
import { DraftChips } from '../../components/phone/DraftChips'
import { DraftScreen } from '../../components/phone/DraftScreen'
import { Banner, Button, IconButton } from '../../components/ui'
import { agentLabel } from '../../lib/agent-identities'
import { useAgentInstall, type BuiltinAvailability } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { DraftPanel, DraftVoice, FirstMessage } from './parts'
import type { Draft } from './use-draft'

/** The draft on a phone: its field stands where the conversation will have it, and every choice behind a chip above it. */
export function PhoneDraft({ draft }: { draft: Draft }) {
  const t = useTranslate()
  const { projectId, project, agent, blocked, usable, simple, sessions, card } = draft
  const warning = draft.warning ? <AgentWarning draft={draft} /> : null
  return (
    <DraftScreen
      title={t(projectId ? 'draft.title' : 'discussions.new')}
      place={project?.name ?? t('discussions.personal')}
      note={simple ? t('draft.subtitle.simple') : undefined}
      projectId={projectId ?? undefined}
      agent={agent}
      leaving={draft.leaving ? <FirstMessage draft={draft} className="draft-thread" /> : null}
      notice={blocked ? <Banner>{blocked}</Banner> : warning}
      usage={simple || !usable ? null : <AccountGlance config={draft.config} onChange={draft.setConfig} enabled={usable} />}
      voice={<DraftVoice draft={draft} />}
      panel={<DraftPanel draft={draft} />}
      drop={draft.drop.handlers}
      chips={
        <DraftChips
          project={project}
          folding={draft.novice ? { less: simple, toggle: draft.toggleOptions } : undefined}
          agent={agent}
          agents={draft.agents}
          onAgent={draft.setAgent}
          availability={draft.availability?.agents}
          lastUsed={draft.lastUsed}
          installs={<>
            {draft.missing.map((entry) => <InstallRow key={entry.agent} entry={entry} onDismiss={() => draft.hideAgent(entry.agent)} />)}
            <HiddenAgents draft={draft} />
          </>}
          commands={draft.commands}
          commandsUnread={draft.commandsUnread}
          sessions={{ list: sessions.list, error: sessions.failed ?? sessions.unread, opening: sessions.opening, open: sessions.open }}
          config={draft.config}
          onConfig={draft.setConfig}
          usable={usable}
          worktreeId={draft.worktreeId}
          onWorktree={(next) => draft.setTree(next ? { kind: 'tree', id: next } : { kind: 'root' })}
          cards={draft.cards}
          card={card}
          onCard={draft.setCard}
          topics={draft.topics}
          topicId={draft.topicId}
          onTopic={draft.setTopic}
        />
      }
    >
      {draft.cardPending ? null : (
        <Composer
          {...draft.composer}
          // A sentence rather than just the number: a CLI unaware of the card has already
          // interpreted bare “#5” as the fifth item in a list.
          initialText={card ? `${t('draft.card.prompt', { number: card.number })} ` : ''}
        />
      )}
    </DraftScreen>
  )
}

/**
 * Missing CLI: availability, install button and option to stop suggesting it. During
 * installation, the row becomes its progress display.
 */
function InstallRow({ entry, onDismiss }: { entry: BuiltinAvailability; onDismiss: () => void }) {
  const t = useTranslate()
  const label = agentLabel(entry.agent)
  const install = useAgentInstall(entry, label)
  if (install.progress) {
    return (
      <div className="rounded-lg border border-line p-3">
        <AgentInstallProgress label={label} version={entry.preferredVersion} progress={install.progress} />
      </div>
    )
  }
  if (!install.offered) return null
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-line p-2">
      <span className="min-w-0 text-xs leading-snug text-ink-faint">{install.status}</span>
      <span className="flex shrink-0 items-center gap-1">
        <Button size="sm" variant="secondary" disabled={install.busy} onClick={install.start}>
          {install.action}
        </Button>
        <IconButton label={t('agent.install.dismiss')} size="sm" onClick={onDismiss}>
          <EyeOff size={14} />
        </IconButton>
      </span>
    </div>
  )
}

/** A subtle row restores hidden choices: hiding is not configuration and should not require visiting settings. */
function HiddenAgents({ draft: { hidden, revealAgents } }: { draft: Draft }) {
  const t = useTranslate()
  if (hidden.length === 0) return null
  return (
    <p className="text-xs text-ink-faint">
      {t('agent.install.hidden', { labels: hidden.map((entry) => agentLabel(entry.agent)).join(', ') })}{' '}
      <button type="button" className="underline hover:text-ink" onClick={revealAgents}>
        {t('agent.install.reveal')}
      </button>
    </p>
  )
}

function AgentWarning({ draft: { agent, entry, warning } }: { draft: Draft }) {
  return (
    <p className="text-xs sg-notice sg-notice-caution sg-notice-message phone:type-13">
      <span>{warning}</span>
      <AgentCauseLink agent={agent} signIn={entry?.custom?.state === 'sign_in_required'} />
    </p>
  )
}
