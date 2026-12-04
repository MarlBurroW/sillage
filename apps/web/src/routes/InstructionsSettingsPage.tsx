import { HowItWorks, INSTRUCTIONS_HELP } from '../components/instructions/HowItWorks'
import { GlobalInstructions } from '../components/instructions/Instructions'
import { SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'
import { useTranslate } from '../lib/i18n'

/**
 * Global SILLAGE.md section, injected into every instance session, Claude and Codex alike.
 * Project sections are configured on project pages.
 */
export function InstructionsSettingsPage() {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('instructions.section.title')} description={t('instructions.section.description')} hint={t('instructions.section.banner')} />
      {/* The mechanism stays one click away beside the editor, as on the project page: six points are too many for a tooltip. */}
      <SettingsGroup plain>
        <HowItWorks items={INSTRUCTIONS_HELP} />
        <GlobalInstructions />
      </SettingsGroup>
    </div>
  )
}
