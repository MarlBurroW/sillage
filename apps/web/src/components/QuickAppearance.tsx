import { Contrast, Moon, Sun } from 'lucide-react'
import type { ReactElement, ReactNode, RefObject } from 'react'
import { APPEARANCE_SETTINGS, appearanceText, useAppearance, type AppearanceKey } from '../lib/appearance'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { THEMES, THEME_LABELS, useTheme, type Theme } from '../lib/theme'
import { THINKING_DISPLAYS, THINKING_DISPLAY_LABELS, thinkingDisplay } from '../lib/thinking-display'
import { TOOL_STYLES, TOOL_STYLE_LABELS, toolStyle } from '../lib/tool-style'
import { TYPING_INDICATORS, TYPING_INDICATOR_LABELS, typingIndicator } from '../lib/typing-indicator'
import { usePhoneLayout } from '../lib/viewport'
import { AppearanceControls } from './AppearanceControls'
import { TypingIndicator } from './chat/TypingIndicator'
import { QuickPanel } from './QuickPanel'
import { Slide } from './settings/Slide'
import { Segmented, Select } from './ui'

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: <Sun size={14} className="shrink-0" />,
  dark: <Moon size={14} className="shrink-0" />,
  'dark-contrast': <Contrast size={14} className="shrink-0" />,
}

/**
 * Appearance within reach of the rail: the settings people adjust by eye, while looking at what
 * they change. What needs a preview of its own (fonts, code palette, session rows) stays in
 * Settings.
 */
export function QuickAppearance({ trigger, open, onOpenChange, opener }: {
  trigger: ReactElement<{ onClick?: () => void }>
  /** Opened from elsewhere, as `QuickPanel` says. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  opener?: RefObject<HTMLElement | null>
}) {
  const t = useTranslate()
  const wide = !usePhoneLayout()
  const Controls = wide ? DeskControls : PhoneControls
  return (
    <QuickPanel trigger={trigger} wide={wide} title={t('settings.appearance.title')} side="right" className="w-80" open={open} onOpenChange={onOpenChange} opener={opener}
      more={{ label: t('quickAppearance.all'), to: '/settings/apparence' }}>
      <Controls />
    </QuickPanel>
  )
}

/** The names of the drawings that move are in their tooltips: a drawing needs no word. */
function DeskControls() {
  const t = useTranslate()
  const [theme, setTheme] = useTheme()
  const appearance = useAppearance()
  const style = toolStyle.use()
  const thinking = thinkingDisplay.use()
  const indicator = typingIndicator.use()
  const slide = (name: AppearanceKey, title: MessageKey, short = title) => {
    const { min, max, step } = APPEARANCE_SETTINGS[name]
    const value = appearance.values[name]
    return (
      <div className="flex h-9 items-center gap-3 text-13 text-ink-soft">
        <span className="min-w-0 flex-1 truncate">{t(short)}</span>
        <Slide className="w-50 shrink-0" label={t(title)} hue={name === 'hue'} value={value} min={min} max={max} step={step} text={appearanceText(name, value)} onChange={(next) => appearance.set(name, next)} />
      </div>
    )
  }
  return (
    <div data-quick-appearance-panel className="desk-quick min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-1">
      <section>
        <h3>{t('settings.theme.title')}</h3>
        <Segmented fill label={t('settings.theme.title')} value={theme} onChange={setTheme}
          options={THEMES.map((option) => ({ value: option, label: t(THEME_LABELS[option]), text: option === 'dark-contrast' ? t('quickAppearance.theme.contrast') : t(THEME_LABELS[option]) }))} />
        {/* Same rule as Settings: the contrast theme is neutral, only brightness acts on it. */}
        {theme === 'dark-contrast' ? null : <>{slide('hue', 'appearance.hue.title')}{slide('tint', 'appearance.tint.title')}</>}
        {slide('lift', 'appearance.lift.title')}
      </section>
      <section>
        <h3>{t('appearance.category.reading')}</h3>
        {slide('readingSize', 'appearance.readingSize.title', 'appearance.readingSize.short')}
        {slide('conversationWidth', 'appearance.conversationWidth.title', 'appearance.conversationWidth.short')}
      </section>
      <section>
        <h3>{t('toolStyle.title')}</h3>
        <Select placeholder={t('toolStyle.title')} value={style} onChange={toolStyle.apply}
          options={TOOL_STYLES.map((option) => ({ value: option, label: t(TOOL_STYLE_LABELS[option]) }))} />
        <h3>{t('thinkingDisplay.title')}</h3>
        <Segmented fill label={t('thinkingDisplay.title')} value={thinking} onChange={thinkingDisplay.apply}
          options={THINKING_DISPLAYS.map((option) => ({ value: option, label: t(THINKING_DISPLAY_LABELS[option]), text: t(THINKING_DISPLAY_LABELS[option]) }))} />
        <h3>{t('settings.typingIndicator.title')}</h3>
        <Segmented fill label={t('settings.typingIndicator.title')} value={indicator} onChange={typingIndicator.apply}
          options={TYPING_INDICATORS.map((option) => ({ value: option, label: t(TYPING_INDICATOR_LABELS[option]), icon: <TypingIndicator variant={option} size={18} /> }))} />
      </section>
    </div>
  )
}

function PhoneControls() {
  const t = useTranslate()
  const [theme, setTheme] = useTheme()
  const appearance = useAppearance()
  const style = toolStyle.use()
  const thinking = thinkingDisplay.use()
  const indicator = typingIndicator.use()

  return (
    <div data-quick-appearance-panel className="flex min-h-0 flex-1 flex-col divide-y divide-line overflow-y-auto overscroll-contain px-3 [&>*]:py-3">
      <section className="flex flex-col gap-2">
        <Label>{t('settings.theme.title')}</Label>
        <Segmented fill label={t('settings.theme.title')} value={theme} onChange={setTheme}
          options={THEMES.map((option) => ({
            value: option,
            label: t(THEME_LABELS[option]),
            icon: THEME_ICONS[option],
            text: option === 'dark-contrast' ? t('quickAppearance.theme.contrast') : t(THEME_LABELS[option]),
          }))} />
        {/* Same rule as Settings: the contrast theme is neutral, only brightness acts on it. */}
        <AppearanceControls compact appearance={appearance} keys={theme === 'dark-contrast' ? ['lift'] : ['hue', 'tint', 'lift']} />
      </section>

      <section className="flex flex-col gap-2">
        <Label>{t('appearance.category.reading')}</Label>
        {/* A phone is narrower than the narrowest conversation: its width would change nothing. */}
        <AppearanceControls compact appearance={appearance} keys={['readingSize']} />
      </section>

      <section className="flex flex-col gap-3">
        <Select label={t('toolStyle.title')} value={style} onChange={toolStyle.apply}
          options={TOOL_STYLES.map((option) => ({ value: option, label: t(TOOL_STYLE_LABELS[option]) }))} />
        <div className="flex flex-col gap-1.5">
          <Label>{t('thinkingDisplay.title')}</Label>
          <Segmented fill label={t('thinkingDisplay.title')} value={thinking} onChange={thinkingDisplay.apply}
            options={THINKING_DISPLAYS.map((option) => ({ value: option, label: t(THINKING_DISPLAY_LABELS[option]), text: t(THINKING_DISPLAY_LABELS[option]) }))} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{t('settings.typingIndicator.title')}</Label>
          {/* Each animation is its own picture: names only in the tooltip. */}
          <Segmented fill label={t('settings.typingIndicator.title')} value={indicator} onChange={typingIndicator.apply}
            options={TYPING_INDICATORS.map((option) => ({ value: option, label: t(TYPING_INDICATOR_LABELS[option]), icon: <TypingIndicator variant={option} size={18} /> }))} />
        </div>
      </section>
    </div>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <span className="text-sm font-medium text-ink-soft">{children}</span>
}
