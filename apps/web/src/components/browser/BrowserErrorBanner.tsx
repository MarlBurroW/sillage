import type { ReactNode } from 'react'
import { browserError, launchError, type BrowserError } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { Banner, InfoHint } from '../ui'

/** A browser's error in the reader's language; behind an icon, the server's own words where they name what to fix. */
export function BrowserErrorBanner({ error }: { error: BrowserError }) {
  const t = useTranslate()
  const { text, detail } = browserError(error, t)
  return (
    // Left-aligned even inside a centred empty state.
    <div className="w-full shrink-0 text-left" data-browser-error={error.code}>
      <Banner tone="critical">
        {/* Beside the text: after its last word, the icon fell alone on a line of its own on phones. */}
        <span className="flex items-start gap-0.5">
          <span className="min-w-0">{text}</span>
          {detail ? <span className="-my-0.5 flex shrink-0 pointer-coarse:-mx-1.5 pointer-coarse:-my-2"><InfoHint label={t('browser.error.details')}>{detail}</InfoHint></span> : null}
        </span>
      </Banner>
    </div>
  )
}

/** What an action on a browser failed for: why it did not open, else what the action itself says of it. */
export function BrowserFailure({ error, children }: { error: unknown; children: ReactNode }) {
  const launch = launchError(error)
  return launch ? <BrowserErrorBanner error={launch} /> : children
}
