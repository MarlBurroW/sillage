import { Check, Copy, ExternalLink, Hourglass, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { Button, buttonClass, RowCause } from '../ui'

/**
 * What the sign-in windows of larger screens are made of, whoever signs in: a CLI of the host, an
 * account of its own, a model provider, an agent somebody added. One window of 480 px (`FormDialog`):
 * it gets ready by itself, shows one thing to do, waits by itself, and closes when it is done. A code
 * to take elsewhere has no main action: the way on is on the other page.
 */

/** Nothing to do yet, or no longer: the CLI gets its page ready, or checks what it was given. */
export function SignInBusy({ children }: { children: ReactNode }) {
  return <p role="status" className="desk-sign-busy"><LoaderCircle size={14} aria-hidden="true" className="motion-safe:animate-spin" /><span>{children}</span></p>
}

/** What is to be done elsewhere and brought back, in order. */
export function SignInSteps({ children }: { children: ReactNode }) {
  return <ol className="desk-sign-steps">{children}</ol>
}

export function SignInStep({ n, children }: { n: number; children: ReactNode }) {
  return <li><i aria-hidden="true">{n}</i><div>{children}</div></li>
}

/** The page of the service, in another tab: `first` is where the window opens. */
export function SignInPage({ href, first = false, children }: { href: string; first?: boolean; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" autoFocus={first || undefined} className={buttonClass({ variant: 'secondary', size: 'low' })}><ExternalLink size={14} aria-hidden="true" />{children}</a>
}

/** A code to type on the page of the service. */
export function SignInCode({ text, code, url, open }: { text: ReactNode; code: string; url: string | null; open: string }) {
  const t = useTranslate()
  const { state, copy } = useCopy()
  return (
    <div className="desk-sign-code">
      <p>{text}</p>
      <code data-selectable="">{code}</code>
      <div>
        {url ? <SignInPage first href={url}>{open}</SignInPage> : null}
        <Button size="low" variant="secondary" icon={state === 'copied' ? <Check size={14} className="text-positive" /> : <Copy size={14} />} onClick={() => copy(code)}>
          {t(state === 'copied' ? 'common.copied' : state === 'failed' ? 'code.copy.failed' : 'signIn.copyCode')}
        </Button>
      </div>
    </div>
  )
}

/** The other page has the floor: this window follows by itself. */
export function SignInWaiting({ children }: { children: ReactNode }) {
  return <RowCause live icon={<Hourglass size={14} aria-hidden="true" className="text-ink-faint" />}>{children}</RowCause>
}

/** Why it stopped, whole, with what the CLI wrote last. */
export function SignInFailure({ output, children }: { output?: string | null; children: ReactNode }) {
  const t = useTranslate()
  return <RowCause live tone="critical" output={output ? { text: output, label: t('signIn.output') } : undefined}>{children}</RowCause>
}
