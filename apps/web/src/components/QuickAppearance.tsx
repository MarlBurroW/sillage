import { Contrast, Moon, Sun } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { useAppearance } from '../lib/appearance'
import { useTranslate } from '../lib/i18n'
import { THEMES, THEME_LABELS, useTheme, type Theme } from '../lib/theme'
import { THINKING_DISPLAYS, THINKING_DISPLAY_LABELS, useThinkingDisplay } from '../lib/thinking-display'
import { TOOL_STYLES, TOOL_STYLE_LABELS, useToolStyle } from '../lib/tool-style'
import { TYPING_INDICATORS, TYPING_INDICATOR_LABELS, useTypingIndicator } from '../lib/typing-indicator'
import { AppearanceControls } from './AppearanceControls'
import { TypingIndicator } from './chat/TypingIndicator'
import { QuickPanel } from './QuickPanel'
import { Segmented, Select } from './ui'

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: <Sun size={14} className="shrink-0" />,
  dark: <Moon size={14} className="shrink-0" />,
  'dark-contrast': <Contrast size={14} className="shrink-0" />,
}

/**
 * Appearance within reach of the rail: the settings people adjust by eye, while looking at what
 * they change. What needs a preview of its own (fonts, code palette, session rows) stays in
 * Settings. On a phone the rail sits in a drawer that covers the page: the entry puts it away first.
 */
export function QuickAppearance({ trigger, wide, onLeaveDrawer, open, onOpenChange }: {
  trigger: ReactElement<{ onClick?: () => void }>
  wide: boolean
  /** Puts the phone drawer away, so the page shows behind the sheet. */
  onLeaveDrawer: () => void
  /** Opened from elsewhere, as `QuickPanel` says. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const t = useTranslate()
  return (
    <QuickPanel trigger={trigger} wide={wide} title={t('settings.appearance.title')} side="right" className="w-80" onOpen={onLeaveDrawer} open={open} onOpenChange={onOpenChange}
      more={{ label: t('quickAppearance.all'), to: '/settings/apparence' }}>
      <Controls wide={wide} />
    </QuickPanel>
  )
}

function Controls({ wide }: { wide: boolean }) {
  const t = useTranslate()
  const [theme, setTheme] = useTheme()
  const appearance = useAppearance()
  const [toolStyle, setToolStyle] = useToolStyle()
  const [thinking, setThinking] = useThinkingDisplay()
  const [indicator, setIndicator] = useTypingIndicator()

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
        <AppearanceControls compact appearance={appearance} keys={wide ? ['readingSize', 'conversationWidth'] : ['readingSize']} />
      </section>

      <section className="flex flex-col gap-3">
        <Select label={t('toolStyle.title')} value={toolStyle} onChange={setToolStyle}
          options={TOOL_STYLES.map((option) => ({ value: option, label: t(TOOL_STYLE_LABELS[option]) }))} />
        <div className="flex flex-col gap-1.5">
          <Label>{t('thinkingDisplay.title')}</Label>
          <Segmented fill label={t('thinkingDisplay.title')} value={thinking} onChange={setThinking}
            options={THINKING_DISPLAYS.map((option) => ({ value: option, label: t(THINKING_DISPLAY_LABELS[option]), text: t(THINKING_DISPLAY_LABELS[option]) }))} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{t('settings.typingIndicator.title')}</Label>
          {/* Each animation is its own picture: names only in the tooltip. */}
          <Segmented fill label={t('settings.typingIndicator.title')} value={indicator} onChange={setIndicator}
            options={TYPING_INDICATORS.map((option) => ({ value: option, label: t(TYPING_INDICATOR_LABELS[option]), icon: <TypingIndicator variant={option} size={18} /> }))} />
        </div>
      </section>
    </div>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <span className="text-sm font-medium text-ink-soft">{children}</span>
}
