import { ToolStyleControls } from '../components/ToolStyleControls'
import { ThinkingDisplayControls } from '../components/ThinkingDisplayControls'
import { SessionRowsControls } from '../components/SessionRowsControls'
import { Bot, Code, Contrast, Moon, Palette, Sun, TextQuote, Type } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppearanceControls } from '../components/AppearanceControls'
import { AppearancePresets } from '../components/AppearancePresets'
import { FontControls } from '../components/FontControls'
import { ReadingPreview } from '../components/ReadingPreview'
import { SyntaxThemeControls } from '../components/SyntaxThemeControls'
import { TypingIndicatorControls } from '../components/TypingIndicatorControls'
import { Logo } from '../components/Logo'
import { useAppearance } from '../lib/appearance'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { THEMES, THEME_LABELS, useTheme, type Theme } from '../lib/theme'
import { PageTabs, TabStrip, cx } from '../components/ui'
import { DeskAppearance } from '../components/settings/DeskAppearance'
import { SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: <Sun size={15} />,
  dark: <Moon size={15} />,
  'dark-contrast': <Contrast size={15} />,
}

const CATEGORIES = [
  { key: 'interface', icon: Palette },
  { key: 'reading', icon: TextQuote },
  { key: 'fonts', icon: Type },
  { key: 'motion', icon: Logo },
  { key: 'code', icon: Code },
  // Key kept from when the tab held tools only: links still open it.
  { key: 'tools', icon: Bot },
] as const

export function AppearanceSection() {
  const [theme, setTheme] = useTheme()
  const appearance = useAppearance()
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [params] = useSearchParams()
  const category = CATEGORIES.find(({ key }) => key === params.get('section'))?.key ?? 'interface'

  const tabs = (
    <PageTabs className="mb-4">
      <TabStrip label={t('appearance.navigation')} value={category} fill="even" look={phone ? 'chips' : 'line'}
        items={CATEGORIES.map(({ key, icon: Icon }) => {
          const search = new URLSearchParams(params)
          // The first tab is the page's own address: one place, found again under one name.
          if (key === 'interface') search.delete('section')
          else search.set('section', key)
          return { value: key, label: t(`appearance.category.${key}`), icon: phone ? undefined : <Icon size={15} className="roomy:size-4" />, to: { search: `?${search}` } }
        })} />
    </PageTabs>
  )

  if (!phone) return (
    <>
      <SettingsHeader title={t('settings.appearance.title')} description={t('settings.appearance.description')} />
      {tabs}
      <DeskAppearance tab={category} appearance={appearance} theme={theme} setTheme={setTheme} />
    </>
  )

  return (
    // One scroller, the page's: a view with its own took the finger and moved nothing, its height being its content's.
    <div className="flex flex-col">
      <SettingsHeader
        title={t('settings.appearance.title')}
        description={t('settings.appearance.description')}
      />
      {tabs}
      {/* Keep each view mounted so advanced controls survive navigation; the settings page remembers where each was left. */}
      <section aria-label={t('appearance.category.interface')} hidden={category !== 'interface'}>
        <div className="flex flex-col gap-4">
        <SettingsGroup plain title={t('settings.theme.title')} hint={t('settings.theme.description')}>
            <div className="grid grid-cols-3 gap-2">
              {THEMES.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setTheme(option)}
                  aria-pressed={theme === option}
                  className={cx(
                    'flex flex-col items-center gap-2 rounded-md border px-3 py-3 transition-colors',
                    theme === option
                      ? 'border-accent bg-accent-wash text-ink'
                      : 'border-line text-ink-soft hover:border-line-strong hover:text-ink',
                  )}
                >
                  {THEME_ICONS[option]}
                  <span className="text-xs font-medium">{t(THEME_LABELS[option])}</span>
                </button>
              ))}
            </div>

            {/*
             * The contrast theme is neutral by design: hue and intensity do nothing; only
             * brightness has an effect.
             */}
            {theme === 'dark-contrast' ? <AppearanceControls appearance={appearance} keys={['lift']} /> : (
              <>
                <AppearancePresets appearance={appearance} theme={theme} />
                <details className="border-t border-line pt-2">
                  <summary className="cursor-pointer py-2 text-sm font-medium text-ink-soft">{t('appearance.advanced')}</summary>
                  <div className="pt-3"><AppearanceControls appearance={appearance} /></div>
                </details>
              </>
            )}
        </SettingsGroup>

        <SettingsGroup plain title={t('sessionRows.title.computer')} hint={t('sessionRows.description')}>
          <SessionRowsControls />
        </SettingsGroup>

        </div>
      </section>

      <section aria-label={t('appearance.category.reading')} hidden={category !== 'reading'}>
        <SettingsGroup plain title={t('settings.reading.title')} hint={t('settings.reading.description')}>
          <div className="@container">
          <div className="grid items-start gap-5 @min-[36rem]:grid-cols-2">
            <AppearanceControls
              appearance={appearance}
              keys={['conversationWidth', 'readingSize', 'readingLeading', 'readingSoftness', 'messageContrast']}
              swatches={false}
            />
            <div className="@min-[36rem]:sticky @min-[36rem]:top-[calc(var(--sticky-top,0px)+3.5rem)]">
              <ReadingPreview />
            </div>
          </div>
          </div>
        </SettingsGroup>
      </section>

      <section aria-label={t('appearance.category.fonts')} hidden={category !== 'fonts'}>
        <div className="flex flex-col gap-4">
          <SettingsGroup plain title={t('fonts.sans.title')} hint={t('fonts.sans.description')}>
            <FontControls slot="sans" active={category === 'fonts'} />
          </SettingsGroup>
          <SettingsGroup plain title={t('fonts.mono.title')} hint={t('fonts.mono.description')}>
            <FontControls slot="mono" active={category === 'fonts'} />
          </SettingsGroup>
        </div>
      </section>

      <section aria-label={t('appearance.category.motion')} hidden={category !== 'motion'}>
        <SettingsGroup plain title={t('settings.typingIndicator.title')} hint={t('settings.typingIndicator.description')}>
          <TypingIndicatorControls />
        </SettingsGroup>
      </section>

      <section aria-label={t('appearance.category.code')} hidden={category !== 'code'}>
        <SettingsGroup plain title={t('settings.syntax.title')} hint={t('settings.syntax.description')}>
          <SyntaxThemeControls />
        </SettingsGroup>
      </section>
      <section aria-label={t('appearance.category.tools')} hidden={category !== 'tools'}>
        <div className="flex flex-col gap-4">
          <SettingsGroup plain title={t('toolStyle.title')} hint={t('toolStyle.description')}>
            <ToolStyleControls />
          </SettingsGroup>
          <SettingsGroup plain title={t('thinkingDisplay.title')} hint={<>{t('thinkingDisplay.description')} {t('thinkingDisplay.aboutText')}</>}>
            <ThinkingDisplayControls />
          </SettingsGroup>
        </div>
      </section>
    </div>
  )
}
