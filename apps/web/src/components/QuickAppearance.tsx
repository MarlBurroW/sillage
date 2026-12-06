import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, Contrast, Moon, Sun, X } from 'lucide-react'
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppearance } from '../lib/appearance'
import { useTranslate } from '../lib/i18n'
import { THEMES, THEME_LABELS, useTheme, type Theme } from '../lib/theme'
import { THINKING_DISPLAYS, THINKING_DISPLAY_LABELS, useThinkingDisplay } from '../lib/thinking-display'
import { TOOL_STYLES, TOOL_STYLE_LABELS, useToolStyle } from '../lib/tool-style'
import { TYPING_INDICATORS, TYPING_INDICATOR_LABELS, useTypingIndicator } from '../lib/typing-indicator'
import { AppearanceControls } from './AppearanceControls'
import { TypingIndicator } from './chat/TypingIndicator'
import { IconButton, Popover, Segmented, Select } from './ui'

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: <Sun size={14} className="shrink-0" />,
  dark: <Moon size={14} className="shrink-0" />,
  'dark-contrast': <Contrast size={14} className="shrink-0" />,
}

/**
 * Appearance within reach of the rail: the settings people adjust by eye, while looking at what
 * they change. The app behind is the preview, so the panel holds controls only; what needs a
 * preview of its own (fonts, code palette, session rows) stays in Settings.
 *
 * Beside the page it opens from its rail entry. On a phone the rail sits in a drawer that covers
 * the page, so the entry closes the drawer and the panel opens as a sheet over the lower half,
 * leaving the thread visible above it.
 */
export function QuickAppearance({ trigger, wide, onLeaveDrawer }: {
  trigger: ReactElement<{ onClick?: () => void }>
  wide: boolean
  /** Puts the phone drawer away, so the page shows behind the sheet. */
  onLeaveDrawer: () => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)

  if (wide) {
    return (
      <Popover open={open} onOpenChange={setOpen} trigger={trigger} label={t('settings.appearance.title')} side="right" align="end" className="w-80">
        <Panel onClose={close} wide />
      </Popover>
    )
  }
  return (
    <>
      {cloneElement(trigger, { onClick: () => { onLeaveDrawer(); setOpen(true) } })}
      {/* Not modal: the thread stays live behind, and scrolling it must not close the sheet. */}
      <Dialog.Root open={open} onOpenChange={setOpen} modal={false}>
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()}
            className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[60dvh] flex-col rounded-t-xl border-t border-line shadow-pop">
            <header className="flex shrink-0 items-center gap-2 border-b border-line py-1 pr-1 pl-4">
              <Dialog.Title className="flex-1 text-sm font-semibold">{t('settings.appearance.title')}</Dialog.Title>
              <Dialog.Close asChild><IconButton label={t('common.close')}><X size={18} /></IconButton></Dialog.Close>
            </header>
            <Panel onClose={close} wide={false} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

function Panel({ onClose, wide }: { onClose: () => void; wide: boolean }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const [theme, setTheme] = useTheme()
  const appearance = useAppearance()
  const [toolStyle, setToolStyle] = useToolStyle()
  const [thinking, setThinking] = useThinkingDisplay()
  const [indicator, setIndicator] = useTypingIndicator()

  return (
    <>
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
      <footer className="shrink-0 border-t border-line p-1.5 pb-[max(0.375rem,var(--sg-safe-bottom))]">
        <button type="button" onClick={() => { onClose(); navigate('/settings/apparence') }}
          className="flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 text-sm text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11">
          {t('quickAppearance.all')}<ArrowRight size={15} />
        </button>
      </footer>
    </>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <span className="text-sm font-medium text-ink-soft">{children}</span>
}
