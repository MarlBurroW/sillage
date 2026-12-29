import { Check } from 'lucide-react'
import { HighlightedCode } from './chat/HighlightedCode'
import { useTranslate } from '../lib/i18n'
import { SYNTAX_THEMES, SYNTAX_THEME_LABELS, syntaxTheme } from '../lib/syntax-theme'
import { useTheme } from '../lib/theme'
import { cx } from './ui'

/**
 * Preview covering all seven roles: comment, keyword, string, number, function, type, and property.
 * Fewer roles would give an incomplete impression when selecting palettes.
 */
const SAMPLE = `// Occupation de la fenêtre de contexte, telle que le CLI la rapporte.
import { readFile } from 'node:fs/promises'

const SEUIL = 0.85
type Niveau = 'calme' | 'tendu'

export async function decrire(state: ContextState): Promise<string> {
  const ratio = state.usedTokens / state.maxTokens
  const niveau: Niveau = ratio > SEUIL ? 'tendu' : 'calme'
  const modele = await readFile('./modele.txt', 'utf8')

  return \`\${modele} : \${Math.round(ratio * 100)} % (\${niveau})\`
}`

/** Swatch roles in the order they stand out in code. */
export const SYNTAX_SWATCHES = ['keyword', 'string', 'function', 'number', 'comment'] as const

export function SyntaxThemeControls() {
  const [theme] = useTheme()
  const syntax = syntaxTheme.use()
  const t = useTranslate()

  // High-contrast enforces its palette: preview actual rendering rather than an unapplied selection.
  const applies = theme !== 'dark-contrast'

  return (
    <div className="@container flex flex-col gap-3">
      {/*
       * Grid rather than wrapping preserves card widths and prevents selection from redistributing
       * other palettes.
       */}
      <div className="grid grid-cols-2 gap-2 @min-[24rem]:grid-cols-3 @min-[42rem]:grid-cols-5">
        {SYNTAX_THEMES.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => syntaxTheme.apply(option)}
            aria-pressed={syntax === option}
            // Both attributes apply locally so swatches show real palette colors without changing the app.
            data-theme={theme === 'dark-contrast' ? 'dark' : theme}
            data-syntax={option}
            className={cx(
              'flex min-w-0 flex-col items-stretch gap-1.5 rounded-md border px-2.5 py-2 transition-colors',
              syntax === option
                ? 'border-accent bg-accent-wash text-ink'
                : 'border-line text-ink-soft hover:border-line-strong hover:text-ink',
            )}
          >
            <span className="flex items-center justify-between gap-1">
              <span className="flex shrink-0 gap-1">
                {SYNTAX_SWATCHES.map((role) => (
                  <span
                    key={role}
                    aria-hidden
                    className="size-2.5 rounded-full"
                    style={{ background: `var(--sg-syn-${role})` }}
                  />
                ))}
              </span>
              <Check size={13} className={cx('shrink-0 text-accent', syntax === option ? '' : 'invisible')} />
            </span>
            {/* Names stay below swatches so narrow settings panels do not reduce them to ellipses. */}
            <span className="truncate text-left text-xs font-medium">
              {t(SYNTAX_THEME_LABELS[option])}
            </span>
          </button>
        ))}
      </div>

      {applies ? null : (
        <p className="text-xs sg-notice sg-notice-caution sg-notice-message">{t('theme.syntax.contrastNotice')}</p>
      )}

      <HighlightedCode
        code={SAMPLE}
        language="ts"
        className="rounded-md border border-line bg-sunken p-3 font-mono text-xs"
      />
    </div>
  )
}
