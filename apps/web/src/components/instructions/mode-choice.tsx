import type { InstructionsMode } from '@sillage/protocol'
import { useCarriedState } from '../../lib/carried-state'
import { useTranslate } from '../../lib/i18n'
import { useProjectDefaults } from '../../lib/user-settings'
import { Select } from '../ui'

/** Creation-time choice; auto lets the server inspect the directory. */
type InstructionsModeChoice = InstructionsMode | 'auto'

/**
 * Creation form choice follows account defaults until explicitly changed. Settings arrive after
 * initial render, requiring synchronization or the form would wrongly display directory-based
 * defaults.
 */
export function useInstructionsModeChoice(form: string): [InstructionsModeChoice, (next: InstructionsModeChoice) => void] {
  const defaults = useProjectDefaults()
  const [chosen, setChosen] = useCarriedState<InstructionsModeChoice | null>(`instructions.mode:${form}`, null)
  return [chosen ?? defaults.instructionsMode, setChosen]
}

export function InstructionsModeSelect({
  value,
  onChange,
}: {
  value: InstructionsModeChoice
  onChange: (value: InstructionsModeChoice) => void
}) {
  const t = useTranslate()
  return (
    <Select
      label={t('instructions.mode')}
      value={value}
      onChange={onChange}
      options={[
        { value: 'auto', label: t('instructions.mode.auto'), hint: t('instructions.mode.auto.hint') },
        { value: 'sillage', label: t('instructions.mode.sillage'), hint: t('instructions.mode.sillage.hint') },
        { value: 'repo', label: t('instructions.mode.repo'), hint: t('instructions.mode.repo.hint') },
      ]}
    />
  )
}

/** API value: omit for auto. */
export function instructionsModeField(choice: InstructionsModeChoice) {
  return choice === 'auto' ? {} : { instructionsMode: choice }
}
