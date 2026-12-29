import { useSearchParams } from 'react-router-dom'
import { DeskInstructions } from '../components/instructions/DeskInstructions'
import { HowItWorks, INSTRUCTIONS_HELP } from '../components/instructions/HowItWorks'
import { GlobalInstructions, PersonalInstructions, type Drafts } from '../components/instructions/Instructions'
import { LAYER_ICONS, LayerCard, LayerCards, linesLabel } from '../components/instructions/layers'
import { SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'
import { useTranslate } from '../lib/i18n'
import { useGlobalInstructions, usePersonalInstructions } from '../lib/instructions'
import { keptTexts } from '../lib/kept-text'
import { usePhoneLayout } from '../lib/viewport'

type Section = 'personal' | 'global'
const SECTIONS: Section[] = ['personal', 'global']

/**
 * The SILLAGE.md sections kept outside projects, injected into sessions whatever their CLI: the
 * instance's and the account's own, chosen by the same cards as in a conversation's dialog. A third
 * card names the projects' own instructions, edited on each project page, so the three kinds are
 * seen together here too.
 */
export function InstructionsSettingsPage() {
  // Kept above the page: going to read another layer, or any other page, loses nothing of what is being written.
  const drafts = keptTexts('instructions')
  return usePhoneLayout() ? <PhoneInstructions drafts={drafts} /> : <DeskInstructions drafts={drafts} />
}

function PhoneInstructions({ drafts }: { drafts: Drafts }) {
  const t = useTranslate()
  const [params, setParams] = useSearchParams()
  const { data: global } = useGlobalInstructions()
  const { data: personal } = usePersonalInstructions()
  const section = SECTIONS.find((value) => value === params.get('section')) ?? 'personal'
  const choose = (next: Section) => () => setParams(next === 'personal' ? {} : { section: next }, { replace: true })
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('instructions.section.title')} description={t('instructions.section.description')} hint={t('instructions.section.banner')} />
      <SettingsGroup plain>
        <LayerCards label={t('instructions.section.title')}>
          <LayerCard icon={LAYER_ICONS.global} label={t('instructions.tab.global')} status={linesLabel(t, global?.content)}
            selected={section === 'global'} onSelect={choose('global')} locked={global && !global.canEdit ? t('instructions.place.adminOnly') : undefined} />
          <LayerCard icon={LAYER_ICONS.personal} label={t('instructions.tab.personal')} status={linesLabel(t, personal?.content)}
            selected={section === 'personal'} onSelect={choose('personal')} />
          <LayerCard icon={LAYER_ICONS.project} label={t('instructions.tab.projects')} status={t('instructions.layer.onProjectPage')} />
        </LayerCards>
        {/* Under the cards, as on the project page: seven points are too many for a tooltip. */}
        <HowItWorks items={INSTRUCTIONS_HELP} />
        {section === 'personal' ? <PersonalInstructions drafts={drafts} /> : <GlobalInstructions drafts={drafts} />}
      </SettingsGroup>
    </div>
  )
}
