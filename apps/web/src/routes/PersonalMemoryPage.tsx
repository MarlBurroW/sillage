import { Plus } from 'lucide-react'
import { useState } from 'react'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { ProjectMemory } from '../components/instructions/ProjectMemory'
import { AddMemory, PhoneMemory } from '../components/phone/PhoneMemory'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { ScreenButton, ScrollArea } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'

export function PersonalMemoryPage() {
  const t = useTranslate()
  const [adding, setAdding] = useState(false)
  if (usePhoneLayout()) return (
    <PhoneScreen title={t('discussions.memory')} info={t('discussions.memory.description')} memory="personal-memory" contentClassName="px-3 pt-2 pb-4"
      actions={<ScreenButton label={t('discussions.memory.add')} onClick={() => setAdding(true)}><Plus /></ScreenButton>}
      over={<AddMemory open={adding} onOpenChange={setAdding} />}>
      <PhoneMemory projectId={null} />
    </PhoneScreen>
  )
  return <ScrollArea memory="personal-memory" className="h-full">
    <header className="flex items-center gap-3 border-b border-line p-3"><NavColumnUnfoldButton /><h1 className="text-sm font-semibold">{t('discussions.memory')}</h1></header>
    <div className="mx-auto max-w-3xl p-4 md:p-8"><ProjectMemory projectId={null} /></div>
  </ScrollArea>
}
