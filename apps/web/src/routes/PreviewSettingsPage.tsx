import { BookOpen, CircleCheck, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PREVIEW_HOST_PREFIX } from '@sillage/protocol'
import { Banner, EmptyState, Field, IconButton } from '../components/ui'
import { SettingsForm, SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { PREVIEWS_DOCS_URL, useCheckPreviews, usePreviews } from '../lib/previews'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Preview domain (Server). Previews need hosts of their own, so the admin names a domain whose
 * wildcard reaches this machine, and routes `pv-*` hosts to the preview listener.
 */
export function PreviewSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()
  const { data: settings } = useAppSettings()
  const { data: previews } = usePreviews()
  const update = useUpdateAppSettings()
  const check = useCheckPreviews()
  const [domain, setDomain] = useState('')
  const reset = () => { if (settings) setDomain(settings.previewDomain) }
  useEffect(reset, [settings])
  // Checked on opening and after each save, so the page always says whether previews work.
  const saved = settings?.previewDomain ?? ''
  useEffect(() => {
    if (saved && me?.isAdmin) check.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, me?.isAdmin])

  if (me?.isAdmin !== true) {
    return <EmptyState icon={<ShieldCheck size={22} />} title={t('previewSettings.adminOnly.title')} description={t('previewSettings.adminOnly.description')} />
  }

  const dirty = settings !== undefined && domain.trim().toLowerCase() !== settings.previewDomain
  const example = `${PREVIEW_HOST_PREFIX}3f9a1c2b7d4e.${settings?.previewDomain || domain.trim() || 'example.com'}`
  const port = previews?.listenerPort ?? 7318

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('previewSettings.title')}
        description={t('settings.section.previews.description')}
        hint={t('previewSettings.description')}
        // The setup guide is where this page starts: DNS, certificate and proxy all happen outside Sillage.
        action={phone ? (
          <a href={PREVIEWS_DOCS_URL} target="_blank" rel="noreferrer" aria-label={t('previewSettings.docs')} className="screen-bar-button"><BookOpen aria-hidden /></a>
        ) : (
          <a href={PREVIEWS_DOCS_URL} target="_blank" rel="noreferrer" aria-label={t('previewSettings.docs')} title={t('previewSettings.docs')}
            className="surface inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-md border border-line px-3 text-sm font-medium text-ink transition-[border-color] hover:border-line-strong md:h-9 pointer-coarse:h-11">
            <BookOpen size={15} />{t('previewSettings.docs.short')}
          </a>
        )}
      />
      <SettingsForm
        title={t('previewSettings.domain.title')}
        hint={t('previewSettings.domain.hint', { example })}
        dirty={dirty}
        busy={update.isPending}
        onSubmit={() => update.mutate({ previewDomain: domain.trim().toLowerCase() })}
        onReset={reset}
        extra={update.isSuccess && !dirty ? <span className="text-xs text-positive">{t('settings.saved')}</span> : null}
      >
        <Field
          label={t('previewSettings.domain.label')}
          kind="url"
          placeholder="example.com"
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
        />
        {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
      </SettingsForm>
      {saved ? (
        <SettingsGroup plain title={t('previewSettings.check.title')}
          action={<IconButton size="sm" label={t('previewSettings.check.run')} disabled={check.isPending} onClick={() => check.mutate()}><RefreshCw size={14} /></IconButton>}>
          <div className="flex flex-col gap-3 text-sm">
            {check.data ? (
              <div data-preview-check={check.data.status} className={`flex items-start gap-2 ${check.data.status === 'ok' ? 'text-positive' : 'sg-notice sg-notice-caution px-3 py-2'}`}>
                {check.data.status === 'ok' ? <CircleCheck size={16} className="mt-0.5 shrink-0" /> : <TriangleAlert size={16} className="mt-0.5 shrink-0" />}
                <div className="min-w-0">
                  <p className="font-medium">{t(`previewSettings.check.${check.data.status}`)}</p>
                  {check.data.status !== 'ok' ? <p className="text-ink-soft">{t(`previewSettings.check.${check.data.status}.fix`, { port: previews?.listenerPort ?? 7318, domain: saved })}</p> : null}
                  {check.data.url ? <p className="mt-1 break-all font-mono text-2xs text-ink-faint">{check.data.url}{check.data.detail ? ` · ${check.data.detail}` : ''}</p> : null}
                </div>
              </div>
            ) : check.isPending ? <p className="text-ink-faint">{t('previewSettings.check.running')}</p> : null}
            {check.error instanceof ApiRequestError ? <Banner tone="critical">{check.error.message}</Banner> : null}
          </div>
        </SettingsGroup>
      ) : null}
      <SettingsGroup plain title={t('previewSettings.proxy.title')}
        hint={<><p>{t('previewSettings.proxy.isolation')}</p><p className="mt-2">{t('previewSettings.proxy.more')}</p></>}>
        <div className="flex min-w-0 flex-col gap-3 text-sm">
          <p className="text-ink-soft">{t('previewSettings.proxy.description', { port })}</p>
          <pre className="overflow-x-auto rounded-md bg-sunken p-3 font-mono text-xs">{`*.${settings?.previewDomain || 'example.com'} {
\t@preview header_regexp Host ^${PREVIEW_HOST_PREFIX}[a-f0-9]+\\.
\thandle @preview {
\t\treverse_proxy 127.0.0.1:${port}
\t}
}`}</pre>
        </div>
      </SettingsGroup>
    </div>
  )
}
