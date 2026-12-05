import { useState, type FormEvent } from 'react'
import { USER_BROWSER_LABEL_MAX, type UserBrowserDeviceDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { renameFailure, useRenameUserBrowser } from '../../lib/user-browser'
import { ConfirmDialog, Field } from '../ui'

/** Renames a linked browser from Settings › Your browser. Mounted per browser, so it starts from its name. */
export function RenameBrowserDialog({ device, onClose }: { device: UserBrowserDeviceDto; onClose: () => void }) {
  const t = useTranslate()
  const rename = useRenameUserBrowser()
  const [label, setLabel] = useState(device.label)
  const trimmed = label.trim()
  const unchanged = trimmed === '' || trimmed === device.label
  const failure = renameFailure(rename.error)

  const save = (event?: FormEvent) => {
    event?.preventDefault()
    if (!unchanged) rename.mutate({ id: device.id, label: trimmed }, { onSuccess: onClose })
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('userBrowser.rename.title', { label: device.label })}
      confirmLabel={t('userBrowser.rename.save')}
      busy={rename.isPending}
      confirmDisabled={unchanged}
      onConfirm={() => save()}
    >
      {/* A form of its own, so Enter in the field renames. */}
      <form onSubmit={save}>
        <Field
          label={t('userBrowser.rename.label')}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          maxLength={USER_BROWSER_LABEL_MAX}
          error={failure ? t(`userBrowser.rename.${failure}`) : undefined}
          autoFocus
          required
          data-user-browser-rename
        />
      </form>
    </ConfirmDialog>
  )
}
