import { useState } from 'react'
import { ChevronRight, MessagesSquare, Monitor, Network } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useMachineActions, useMachineCatalog, type MachineLink } from '../../lib/machines'
import { remoteRoot } from '../../lib/remote-path'
import { setNavColumnFolded } from '../../lib/sidebar'
import { useNavModel } from '../nav/nav-model'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, Field, SideLink, SideList } from '../ui'
import * as Sheet from '../ui/Sheet'
import { RemoteProjectMark } from './RemoteProjectMark'

/** One link from Settings, including when its projects are hidden in navigation. */
export function MachineProjects({ link, close }: { link: MachineLink; close: () => void }) {
  const t = useTranslate()
  const { data, error, refetch } = useMachineCatalog(link)
  const [address, setAddress] = useState<string>()
  const localAddress = /^https:\/\/([0-9.]+):[0-9]+$/.exec(link.origin)?.[1]
  const { relocate } = useMachineActions()
  const back = () => { relocate.reset(); setAddress(undefined) }
  if (address !== undefined) return <FormDialog open onOpenChange={back} onBack={back}
    title={t('machines.changeAddress')} hint={t('machines.addressHint', { name: link.name })} dirty={false}
    submitLabel={t('machines.testAddress')} busy={relocate.isPending} submitDisabled={!address.trim()}
    onSubmit={() => relocate.mutate({ id: link.id, address: address.trim() }, { onSuccess: back })}>
    <Field label={t('machines.host')} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254}
      value={address} onChange={(event) => setAddress(event.target.value)} />
    {relocate.error ? <Banner tone="critical">{relocate.error.message}</Banner> : null}
  </FormDialog>
  const open = () => { close(); setNavColumnFolded(false) }
  const style = 'flex min-h-12 items-center gap-3 rounded-md px-2 text-sm hover:bg-surface-high'
  return <Sheet.Root open onOpenChange={close}>
    <Sheet.Content width="28rem">
      <Sheet.Header title={link.name} icon={<Monitor size={18} />} hint={t('machines.openHint')} />
      <Sheet.Body>
        {localAddress ? <button type="button" className={style + ' w-full text-ink-soft'} onClick={() => setAddress(localAddress)}>
          <Network size={16} aria-hidden />
          <span className="flex-1 text-start">{t('machines.changeAddress')}</span>
          <bdi className="text-xs tabular-nums">{localAddress}</bdi>
          <ChevronRight size={14} aria-hidden />
        </button> : null}
        {error ? <><Banner tone="caution">{error.message}</Banner>
          <Button size="sm" onClick={() => void refetch()}>{t('machines.retry')}</Button></>
          : !data ? <p role="status">{t('machines.loading')}</p> : <>
            {data.projects.map(project => (
              <Link key={project.id} className={style} to={remoteRoot(link.id, project.id)} onClick={open}>
                <RemoteProjectMark project={project} size={28} />
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                <ChevronRight size={14} aria-hidden />
              </Link>
            ))}
            {data.personal ? <Link className={style} to={remoteRoot(link.id, null)} onClick={open}>
              <MessagesSquare size={18} aria-hidden /><span className="flex-1">{t('machines.personal')}</span>
              <ChevronRight size={14} aria-hidden />
            </Link> : null}
            {!data.personal && !data.projects.length ? <p>{t('machines.none')}</p> : null}
          </>}
      </Sheet.Body>
    </Sheet.Content>
  </Sheet.Root>
}

export function RemoteDiscussions({ phone }: { phone?: boolean }) {
  const { remote } = useNavModel()
  if (!remote.personal.length) return null
  return phone ? <nav>
    {remote.personal.map(link => <Link key={link.id} className="list-line" to={remoteRoot(link.id, null)}>
      <Monitor aria-hidden size={18} /><span className="list-line-text truncate">{link.name}</span><ChevronRight size={14} aria-hidden />
    </Link>)}
  </nav> : <SideList>
    {remote.personal.map(link => <SideLink key={link.id} icon={<Monitor size={16} />} to={remoteRoot(link.id, null)}>{link.name}</SideLink>)}
  </SideList>
}
