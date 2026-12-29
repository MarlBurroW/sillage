import { AMBIENCE_TINTS, type Ambience } from '@sillage/protocol'
import { ALargeSmall, Blend, Contrast, Droplet, MoveHorizontal, Pipette, RotateCcw, Sun, UnfoldVertical } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { APPEARANCE_SETTINGS, appearanceText, type AppearanceKey, type useAppearance } from '../../lib/appearance'
import { FONT_OPTIONS, SYSTEM_FONT, fonts, loadFont, previewFamily, type FontSlot } from '../../lib/fonts'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { SESSION_ROW_FIELDS, SESSION_ROW_HINTS, SESSION_ROW_LABELS, SESSION_ROW_PRESETS, sessionRowLines, sessionRows } from '../../lib/session-rows'
import { SYNTAX_THEMES, SYNTAX_THEME_LABELS, syntaxTheme } from '../../lib/syntax-theme'
import { THEMES, THEME_LABELS, type Theme } from '../../lib/theme'
import { DEFAULT_THINKING_DISPLAY, THINKING_DISPLAYS, THINKING_DISPLAY_LABELS, thinkingDisplay } from '../../lib/thinking-display'
import { DEFAULT_TOOL_STYLE, TOOL_STYLES, TOOL_STYLE_LABELS, toolStyle } from '../../lib/tool-style'
import { TYPING_INDICATORS, TYPING_INDICATOR_LABELS, typingIndicator } from '../../lib/typing-indicator'
import { TypingIndicator } from '../chat/TypingIndicator'
import { FONT_SAMPLES } from '../FontControls'
import { SYNTAX_SWATCHES } from '../SyntaxThemeControls'
import { ListCard, RowCause, Segmented } from '../ui'
import { AppearancePreview, ThemePicture, useMoves } from './AppearancePreview'
import { Picks } from './Picks'
import { GroupAction, SettingsGroup, SettingsRow } from './SettingsKit'
import { Slide } from './Slide'

type Appearance = ReturnType<typeof useAppearance>
export type AppearanceTab = 'interface' | 'reading' | 'fonts' | 'motion' | 'code' | 'tools'

/**
 * Appearance on larger screens: the choices at the left, what they change at the right, where it stays
 * while one goes down the list or to another tab. A choice is kept as soon as it is made.
 */
export function DeskAppearance({ tab, appearance, theme, setTheme }: {
  tab: AppearanceTab
  appearance: Appearance
  theme: Theme
  setTheme: (theme: Theme) => void
}) {
  const t = useTranslate()
  const part = (key: AppearanceTab, children: ReactNode) => (
    <section aria-label={t(`appearance.category.${key}`)} hidden={tab !== key} className="desk-groups">{children}</section>
  )
  return (
    <div className="desk-looks">
      {/* A column of its own: a name that does not fit there goes to a second line. */}
      <div className="@container/desk-body min-w-0">
        {part('interface', <><ThemeCard theme={theme} setTheme={setTheme} appearance={appearance} /><ColourCard theme={theme} appearance={appearance} /><SessionRowsCard /></>)}
        {part('reading', <Sliders title={t('appearance.reading.group')} appearance={appearance} keys={['conversationWidth', 'readingSize', 'readingLeading', 'readingSoftness', 'messageContrast']} />)}
        {part('fonts', <><FontCard slot="sans" active={tab === 'fonts'} /><FontCard slot="mono" active={tab === 'fonts'} /></>)}
        {part('motion', <MotionCard />)}
        {part('code', <SyntaxCard theme={theme} />)}
        {part('tools', <><ToolsCard /><ThinkingCard /></>)}
      </div>
      <AppearancePreview list={tab === 'interface'} prose={tab === 'reading' || tab === 'fonts' || tab === 'code'} />
    </div>
  )
}

function ThemeCard({ theme, setTheme, appearance: { values: { hue, tint } } }: { theme: Theme; setTheme: (theme: Theme) => void; appearance: Appearance }) {
  const t = useTranslate()
  const title = t('appearance.theme.group')
  return (
    <ListCard title={title} content="bare">
      <Picks pictured label={title} value={theme} onChange={setTheme}
        options={THEMES.map((value) => ({ value, label: t(THEME_LABELS[value]), picture: <ThemePicture theme={value} hue={hue} tint={tint} /> }))} />
    </ListCard>
  )
}

const AMBIENCES = Object.keys(AMBIENCE_TINTS) as Ambience[]

/** The contrast theme is neutral by design: hue and intensity do nothing there, only brightness has an effect. */
function ColourCard({ theme, appearance }: { theme: Theme; appearance: Appearance }) {
  const t = useTranslate()
  if (theme === 'dark-contrast') return <Sliders title={t('appearance.colours.group')} appearance={appearance} keys={['lift']} />
  const ambience = AMBIENCES.find((name) => AMBIENCE_TINTS[name] === appearance.values.tint)
  return (
    <Sliders title={t('appearance.colours.group')} appearance={appearance} keys={['hue', 'tint', 'lift']}>
      <SettingsRow icon={<Contrast size={16} />} title={t('appearance.ambience.title')} hint={t('appearance.presets.hint')}>
        <Segmented label={t('appearance.presets.title')} value={ambience ?? ('' as Ambience)} onChange={(name) => appearance.set('tint', AMBIENCE_TINTS[name])}
          options={AMBIENCES.map((name) => ({ value: name, label: t(`appearance.presets.${name}`) }))} />
      </SettingsRow>
    </Sliders>
  )
}

const SLIDERS: Record<AppearanceKey, { icon: typeof Sun; title: MessageKey; short?: MessageKey; hint: MessageKey }> = {
  hue: { icon: Pipette, title: 'appearance.hue.title', hint: 'appearance.hue.hint' },
  tint: { icon: Droplet, title: 'appearance.tint.title', hint: 'appearance.tint.hint' },
  lift: { icon: Sun, title: 'appearance.lift.title', hint: 'appearance.lift.hint' },
  conversationWidth: { icon: MoveHorizontal, title: 'appearance.conversationWidth.title', short: 'appearance.conversationWidth.short', hint: 'appearance.conversationWidth.hint' },
  readingSize: { icon: ALargeSmall, title: 'appearance.readingSize.title', hint: 'appearance.readingSize.hint' },
  readingLeading: { icon: UnfoldVertical, title: 'appearance.readingLeading.title', hint: 'appearance.readingLeading.hint' },
  readingSoftness: { icon: Blend, title: 'appearance.readingSoftness.title', hint: 'appearance.readingSoftness.hint' },
  messageContrast: { icon: Contrast, title: 'appearance.messageContrast.title', hint: 'appearance.messageContrast.hint' },
}

/** The way back to the defaults is there once one of these left its own. */
function Sliders({ title, appearance: { values, set, reset }, keys, children }: { title: string; appearance: Appearance; keys: AppearanceKey[]; children?: ReactNode }) {
  const t = useTranslate()
  const card = useRef<HTMLDivElement>(null)
  const moved = keys.some((name) => values[name] !== APPEARANCE_SETTINGS[name].fallback)
  return (
    <div ref={card}>
      <SettingsGroup title={title} action={moved ? (
        <GroupAction icon={<RotateCcw size={14} />} label={t('appearance.reset')} variant="ghost" onClick={() => {
          reset(keys)
          // It leaves with what it undid: the keyboard goes on from the first of these.
          card.current?.querySelector<HTMLElement>('input, [role=radio][tabindex="0"]')?.focus({ preventScroll: true })
        }} />
      ) : null}>
        {children}
        {keys.map((name) => {
          const { icon: Icon, title: key, short, hint } = SLIDERS[name]
          const { min, max, step } = APPEARANCE_SETTINGS[name]
          return (
            <SettingsRow key={name} icon={<Icon size={16} />} title={t(short ?? key)} hintLabel={t(key)} hint={t(hint)}>
              <Slide label={t(key)} hue={name === 'hue'} value={values[name]} min={min} max={max} step={step} text={appearanceText(name, values[name])} onChange={(value) => set(name, value)} />
            </SettingsRow>
          )
        })}
      </SettingsGroup>
    </div>
  )
}

/** The phone's words, but for « tokens », which this frame says everywhere. */
const ROW_HINTS = { ...SESSION_ROW_HINTS, usage: 'appearance.rows.usage' } satisfies typeof SESSION_ROW_HINTS

function SessionRowsCard() {
  const t = useTranslate()
  const preset = sessionRows.use()
  const title = t('sessionRows.title')
  return (
    <ListCard title={title} hint={t('sessionRows.description')} content="bare">
      <Picks label={title} value={preset} onChange={sessionRows.apply} mark="data-session-rows-option" options={SESSION_ROW_PRESETS.map((value) => {
        const lines = sessionRowLines(SESSION_ROW_FIELDS[value])
        return {
          value, label: t(SESSION_ROW_LABELS[value]),
          detail: <>{t(ROW_HINTS[value])}<span className="sr-only">, {t(lines > 1 ? 'sessionRows.lines.many' : 'sessionRows.lines.one', { count: lines })}</span></>,
        }
      })} />
    </ListCard>
  )
}

/** Each family is drawn in itself, which downloads them all: only once the tab is open. */
function FontCard({ slot, active }: { slot: FontSlot; active: boolean }) {
  const t = useTranslate()
  const chosen = fonts[slot].use()
  useEffect(() => {
    if (active) for (const option of FONT_OPTIONS[slot]) void loadFont(slot, option.id)
  }, [active, slot])
  const title = t(`fonts.${slot}.title`)
  return (
    <ListCard title={title} hint={<><p>{t(`fonts.${slot}.description`)}</p><p className="mt-2">{t(`fonts.${slot}.hint`)}</p></>} content="bare">
      <Picks label={title} value={chosen} onChange={fonts[slot].apply} options={[
        { value: SYSTEM_FONT, label: t('fonts.system'), detail: t('fonts.default') },
        ...FONT_OPTIONS[slot].map((option) => ({
          value: option.id,
          // Fontsource names end in "Variable": an implementation detail, not part of the family's name.
          label: option.label ?? option.family.replace(/ Variable$/, ''),
          detail: FONT_SAMPLES[slot],
          style: { fontFamily: previewFamily(slot, option.id) },
        })),
      ]} />
    </ListCard>
  )
}

function MotionCard() {
  const t = useTranslate()
  const chosen = typingIndicator.use()
  const still = !useMoves(chosen)
  const title = t('settings.typingIndicator.title')
  return (
    <ListCard title={title} hint={t('settings.typingIndicator.description')} content="bare">
      <Picks pictured still={still} label={title} value={chosen} onChange={typingIndicator.apply}
        options={TYPING_INDICATORS.map((value) => ({ value, label: t(TYPING_INDICATOR_LABELS[value]), picture: <span aria-hidden className="desk-beat"><TypingIndicator variant={value} size={30} /></span> }))} />
    </ListCard>
  )
}

function SyntaxCard({ theme }: { theme: Theme }) {
  const t = useTranslate()
  const chosen = syntaxTheme.use()
  const sharp = theme === 'dark-contrast'
  const title = t('settings.syntax.title')
  return (
    <ListCard title={title} hint={t('settings.syntax.description')} content="bare"
      foot={sharp ? <div className="desk-picks-note"><RowCause>{t('theme.syntax.contrastNotice')}</RowCause></div> : undefined}>
      <Picks label={title} value={chosen} onChange={syntaxTheme.apply} options={SYNTAX_THEMES.map((value) => ({
        value, label: t(SYNTAX_THEME_LABELS[value]),
        // Both attributes stand here only, so that a sample is in the colours of its palette and the app keeps its own.
        detail: <span aria-hidden className="desk-swatches" data-theme={sharp ? 'dark' : theme} data-syntax={value}>{SYNTAX_SWATCHES.map((role) => <i key={role} style={{ background: `var(--sg-syn-${role})` }} />)}</span>,
      }))} />
    </ListCard>
  )
}

function ToolsCard() {
  const t = useTranslate()
  const chosen = toolStyle.use()
  const title = t('toolStyle.title')
  return (
    <ListCard title={title} hint={t('toolStyle.description')} content="bare">
      <Picks label={title} value={chosen} onChange={toolStyle.apply} options={TOOL_STYLES.map((value) => ({
        value, label: t(TOOL_STYLE_LABELS[value]),
        detail: value === DEFAULT_TOOL_STYLE ? t('toolStyle.default') : value === 'sober' ? t('toolStyle.soberHint') : undefined,
      }))} />
    </ListCard>
  )
}

function ThinkingCard() {
  const t = useTranslate()
  const chosen = thinkingDisplay.use()
  const title = t('thinkingDisplay.title')
  return (
    <ListCard title={title} hint={<>{t('thinkingDisplay.description')} {t('thinkingDisplay.aboutText')}</>} content="bare">
      <Picks label={title} value={chosen} onChange={thinkingDisplay.apply} options={THINKING_DISPLAYS.map((value) => ({
        value, label: t(THINKING_DISPLAY_LABELS[value]), detail: value === DEFAULT_THINKING_DISPLAY ? t('toolStyle.default') : undefined,
      }))} />
    </ListCard>
  )
}
