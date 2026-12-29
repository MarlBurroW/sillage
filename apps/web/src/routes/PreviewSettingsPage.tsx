import { BookOpen, CircleAlert, CircleCheck, Globe, LoaderCircle, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { PREVIEW_HOST_PREFIX } from '@sillage/protocol'
import { AdminOnly } from '../components/settings/AdminOnly'
import { SettingsForm, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { Banner, Button, buttonClass, CodeBlock, EmptyState, Field, FieldRow, IconButton, Input, PageState, RowCause, Segmented } from '../components/ui'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { PREVIEWS_DOCS_URL, useCheckPreviews, usePreviews } from '../lib/previews'
import { useTranslate } from '../lib/i18n'
import { useNow } from '../lib/now'
import { relativeDate } from '../lib/dates'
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
  const query = useAppSettings()
  const { data: settings } = query
  const { data: previews } = usePreviews()
  const update = useUpdateAppSettings()
  const check = useCheckPreviews()
  const [domain, setDomain] = useState('')
  const reset = () => { if (settings) setDomain(settings.previewDomain) }
  useLayoutEffect(reset, [settings])
  // Checked on opening and after each save, so the page always says whether previews work.
  const saved = settings?.previewDomain ?? ''
  useEffect(() => {
    if (saved && me?.isAdmin) check.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, me?.isAdmin])

  if (me?.isAdmin !== true && !phone) return <AdminOnly page={t('previewSettings.title')} text={t('previewSettings.adminOnly.description')} />
  if (me?.isAdmin !== true) {
    return <EmptyState icon={<ShieldCheck size={22} />} title={t('previewSettings.adminOnly.title')} description={t('previewSettings.adminOnly.description')} />
  }

  const dirty = settings !== undefined && domain.trim().toLowerCase() !== settings.previewDomain
  const example = `${PREVIEW_HOST_PREFIX}3f9a1c2b7d4e.${settings?.previewDomain || domain.trim() || 'example.com'}`
  const port = previews?.listenerPort ?? 7318
  const save = () => update.mutate({ previewDomain: domain.trim().toLowerCase() })

  if (!phone) return (
    <>
      <SettingsHeader title={t('previewSettings.title')} description={t('settings.section.previews.description')} hint={t('previewSettings.description')}
        action={<a href={PREVIEWS_DOCS_URL} target="_blank" rel="noreferrer" title={t('previewSettings.docs')} className={buttonClass({ variant: 'secondary', size: 'sm' })}><BookOpen size={16} aria-hidden />{t('previewSettings.docs.short')}</a>} />
      <PageState query={query} rows={2} tall titled failed={t('settings.loadError')}>
        <SettingsStack>
          <SettingsForm rows title={t('previewSettings.domain.title')} dirty={dirty} busy={update.isPending} onSubmit={save} onReset={reset}>
            <FieldRow icon={<Globe size={16} />} label={t('previewSettings.domain.label')} hint={t('previewSettings.domain.about')}
              detail={domain.trim() ? <span className="font-mono">{`${PREVIEW_HOST_PREFIX}3f9a1c2b7d4e.${domain.trim().toLowerCase()}`}</span> : t('previewSettings.domain.off')} error={update.error?.message}>
              <Input kind="code" placeholder="example.com" value={domain} onChange={(event) => { if (update.error) update.reset(); setDomain(event.target.value) }} />
            </FieldRow>
            {saved ? <CheckRow check={check} domain={saved} port={port} /> : null}
          </SettingsForm>
          <ProxySample domain={saved || 'example.com'} port={port} />
        </SettingsStack>
      </PageState>
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('previewSettings.title')}
        description={t('settings.section.previews.description')}
        hint={t('previewSettings.description')}
        // The setup guide is where this page starts: DNS, certificate and proxy all happen outside Sillage.
        action={<a href={PREVIEWS_DOCS_URL} target="_blank" rel="noreferrer" aria-label={t('previewSettings.docs')} className="screen-bar-button"><BookOpen aria-hidden /></a>}
      />
      <SettingsForm
        title={t('previewSettings.domain.title')}
        hint={t('previewSettings.domain.hint', { example })}
        dirty={dirty}
        busy={update.isPending}
        onSubmit={save}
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

/** Whether a preview host reaches this Sillage, as the last check left it: what fails stays under its line until a check succeeds. */
function CheckRow({ check, domain, port }: { check: ReturnType<typeof useCheckPreviews>; domain: string; port: number }) {
  const t = useTranslate()
  useNow(60_000)
  const { data, isPending, submittedAt, error, mutate } = check
  const works = data?.status === 'ok'
  // Its place is there from the start: the answer changes the line, never the page.
  const waiting = isPending || (!data && !error)
  const when = relativeDate(submittedAt || Date.now())
  return (
    <SettingsRow
      icon={waiting ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : works ? <CircleCheck size={16} className="text-positive" /> : <CircleAlert size={16} className="text-critical" />}
      title={<span data-preview-check={waiting ? undefined : data?.status}>{waiting ? t('previewSettings.checking') : works ? t('previewSettings.works') : data ? t(`previewSettings.check.${data.status}`).replace(/\.$/, '') : t('previewSettings.checkFailed')}</span>}
      detail={waiting ? t('previewSettings.checking.detail') : works ? t('previewSettings.works.detail', { when }) : t('previewSettings.closed', { when })}
      below={waiting ? undefined : data ? data.status === 'ok' ? undefined : (
        <RowCause tone="critical">
          {t(`previewSettings.check.${data.status}.fix`, { port, domain })}
          {data.url ? <span className="mt-1 block font-mono text-xs break-all text-ink-faint">{[data.url, data.detail].filter(Boolean).join(', ')}</span> : null}
        </RowCause>
      ) : <RowCause live tone="critical">{error?.message}</RowCause>}>
      <Button type="button" size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={isPending} onClick={() => mutate()}>{t('previewSettings.check')}</Button>
    </SettingsRow>
  )
}

/** The rule to copy, with the domain and the port of this instance in it. */
function ProxySample({ domain, port }: { domain: string; port: number }) {
  const t = useTranslate()
  const [proxy, setProxy] = useState<'caddy' | 'nginx'>('caddy')
  const code = proxy === 'caddy' ? `*.${domain} {
    @preview header_regexp Host ^${PREVIEW_HOST_PREFIX}[a-f0-9]+\\.
    handle @preview {
        reverse_proxy 127.0.0.1:${port}
    }
}` : `server {
    listen 443 ssl;
    server_name ~^${PREVIEW_HOST_PREFIX}[a-f0-9]+\\.${domain.replaceAll('.', '\\.')}$;
    ssl_certificate     /etc/ssl/wildcard.${domain}.crt;
    ssl_certificate_key /etc/ssl/wildcard.${domain}.key;

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Hot reload uses WebSockets.
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;
    }
}`
  return (
    <SettingsGroup plain title={t('previewSettings.proxy.title')}
      hint={<><p>{t('previewSettings.proxy.listens', { port })}</p><p className="mt-2">{t('previewSettings.proxy.isolation')}</p><p className="mt-2">{t('previewSettings.proxy.guide')}</p></>}
      action={<Segmented low label={t('previewSettings.proxy.title')} value={proxy} onChange={setProxy} options={[{ value: 'caddy', label: 'Caddy', text: 'Caddy' }, { value: 'nginx', label: 'nginx', text: 'nginx' }]} />}>
      <CodeBlock code={code} label={t('previewSettings.proxy.sample')} />
    </SettingsGroup>
  )
}
