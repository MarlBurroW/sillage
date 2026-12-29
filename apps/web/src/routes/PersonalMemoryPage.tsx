import { Brain, History, Plus } from 'lucide-react'
import { useState } from 'react'
import { AddNote, MemoryChanges, MemoryNotes } from '../components/instructions/MemoryNotes'
import { AddMemory, PhoneMemory } from '../components/phone/PhoneMemory'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { Button, NoMatch, Page, PageBar, PageBody, PageState, PageStrip, ScreenButton, StripSearch } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { useMemoryBrowser, useProjectMemory } from '../lib/memory'
import { usePhoneLayout } from '../lib/viewport'

export function PersonalMemoryPage() {
  const t = useTranslate()
  const [over, setOver] = useState<'add' | 'changes' | null>(null)
  if (usePhoneLayout()) return (
    <PhoneScreen title={t('discussions.memory')} info={t('discussions.memory.description')} memory="personal-memory" contentClassName="px-3 pt-2 pb-4"
      actions={<ScreenButton label={t('discussions.memory.add')} onClick={() => setOver('add')}><Plus /></ScreenButton>}
      over={<AddMemory open={over === 'add'} onOpenChange={(open) => setOver(open ? 'add' : null)} />}>
      <PhoneMemory projectId={null} />
    </PhoneScreen>
  )
  return <DeskMemory over={over} setOver={setOver} />
}

function DeskMemory({ over, setOver }: { over: 'add' | 'changes' | null; setOver: (over: 'add' | 'changes' | null) => void }) {
  const t = useTranslate()
  const memory = useProjectMemory(null)
  const { files, query, search } = useMemoryBrowser(memory.data?.files)
  const count = memory.data?.files.length
  const add = { icon: <Plus size={16} />, label: t('discussions.memory.add'), onSelect: () => setOver('add') }
  return (
    <Page>
      <PageBar mark={<Brain size={20} />} context={t('discussions.title')} title={t('memory.title')} count={count || undefined} hint={t('memory.personal.hint')}
        keys={[{ id: 'changes', icon: <History size={18} />, label: t('discussions.memory.history'), onSelect: () => setOver('changes') }]}
        // Nothing to look at yet: the page itself then holds what begins it.
        primary={count === 0 ? null : add} />
      {/* There with nothing to search too: a strip that left once the answer came would have the page jump. */}
      <PageStrip label={t('memory.search')}><StripSearch label={t('memory.search')} value={query} onChange={search} disabled={count === 0} /></PageStrip>
      <PageBody memory="personal-memory">
        <PageState query={memory} rows={3} tall failed={t('memory.loadError')} icon={<Brain size={22} />}
          empty={count === 0 && { title: t('memory.empty.title'), text: t('memory.empty.hint'), action: <Button size="sm" icon={add.icon} onClick={add.onSelect}>{add.label}</Button> }}>
          {({ canEdit }) => files.length ? <MemoryNotes projectId={null} files={files} canEdit={canEdit} /> : <NoMatch text={query} onClear={() => search('')} />}
        </PageState>
      </PageBody>
      <AddNote projectId={null} open={over === 'add'} onOpenChange={(open) => setOver(open ? 'add' : null)} />
      <MemoryChanges open={over === 'changes'} onOpenChange={(open) => setOver(open ? 'changes' : null)} />
    </Page>
  )
}
