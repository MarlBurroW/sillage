import { KeyRound, UserRound } from 'lucide-react'
import { useState } from 'react'
import { ApiRequestError } from '../lib/api'
import { useCarriedState } from '../lib/carried-state'
import { useTranslate } from '../lib/i18n'
import { pushToast } from '../lib/toasts'
import { useUpdateUser } from '../lib/users'
import { FormDialog } from './settings/SettingsKit'
import { Banner, Button, Field, PageNotice, PasswordField } from './ui'

/** The shortest password an account may have (the protocol's `updateUserBodySchema`). */
export const PASSWORD_MIN = 8

interface AccountFormProps {
  userId: string
  username: string
  displayName: string
  isSelf: boolean
  /** Told what was saved. */
  onDone?: (said: string) => void
}

/**
 * Account editing shared by self-service and administration: identifier, name, password.
 * Self-service requires the current password so unlocked screens cannot allow account takeover.
 */
function useAccountForm({ userId, username, displayName, isSelf, onDone }: AccountFormProps) {
  const updateUser = useUpdateUser()
  const t = useTranslate()

  const [form, setForm] = useCarriedState(`account.form:${userId}`, { username, displayName })
  const [passwords, setPasswords] = useCarriedState(`account.passwords:${userId}`, { current: '', next: '' })
  const [done, setDone] = useState<string | null>(null)

  const identityChanged = form.username !== username || form.displayName !== displayName
  const changingPassword = passwords.next.length > 0
  const canSubmit =
    (identityChanged || changingPassword) &&
    !updateUser.isPending &&
    form.username.trim().length > 0 &&
    form.displayName.trim().length > 0 &&
    (!changingPassword || passwords.next.length >= PASSWORD_MIN) &&
    (!changingPassword || !isSelf || passwords.current.length > 0)

  const submit = () => {
    if (!canSubmit) return
    setDone(null)

    updateUser.mutate(
      {
        id: userId,
        // Send only changed fields: unchanged identifiers would trigger uniqueness checks against themselves.
        ...(form.username !== username ? { username: form.username.trim() } : {}),
        ...(form.displayName !== displayName ? { displayName: form.displayName.trim() } : {}),
        ...(changingPassword
          ? {
              password: passwords.next,
              ...(isSelf ? { currentPassword: passwords.current } : {}),
            }
          : {}),
      },
      {
        onSuccess: () => {
          setPasswords({ current: '', next: '' })
          const said = changingPassword ? t('account.password.changed') : t('account.updated')
          setDone(said)
          onDone?.(said)
        },
      },
    )
  }

  return { form, setForm, passwords, setPasswords, changingPassword, canSubmit, submit, done, busy: updateUser.isPending, refused: updateUser.error instanceof ApiRequestError ? updateUser.error : null }
}

/** On larger screens, a window of its own, saved in its foot. */
export function AccountDialog({ open, onOpenChange, ...account }: Omit<AccountFormProps, 'onDone'> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return open ? <OpenAccountDialog {...account} onDone={() => onOpenChange(false)} /> : null
}

function OpenAccountDialog({ onDone, ...account }: AccountFormProps & { onDone: () => void }) {
  const t = useTranslate()
  const { isSelf } = account
  const { form, setForm, passwords, setPasswords, changingPassword, canSubmit, submit, busy, refused } = useAccountForm({
    ...account,
    // A new password shows nowhere on the page.
    onDone: (said) => { pushToast({ kind: 'said', about: 'account', text: said }, { ttlMs: 5000 }); onDone() },
  })
  const about = refused?.code === 'username_taken' ? 'username' : refused?.code === 'password_incorrect' ? 'current' : null
  return (
    <FormDialog open onOpenChange={onDone} title={t('users.edit.title', { name: account.displayName })} submitLabel={t('account.save.action')} busy={busy} submitDisabled={!canSubmit} onSubmit={submit}
      missing={!form.username.trim() ? { text: t('users.missing.username'), field: 'username' }
        : !form.displayName.trim() ? { text: t('users.missing.displayName'), field: 'display-name' }
          : changingPassword && isSelf && !passwords.current ? { text: t('users.missing.current'), field: 'current-password' }
            : changingPassword && passwords.next.length < PASSWORD_MIN ? { text: t('account.password.short', { count: PASSWORD_MIN }), field: 'new-password' } : null}>
      <div className="grid grid-cols-2 gap-4">
        <Field name="username" label={t('account.username.label')} explain={t('account.username.hint')} value={form.username} autoComplete="off" autoCapitalize="none" spellCheck={false}
          error={about === 'username' ? refused?.message : undefined} onChange={(event) => setForm({ ...form, username: event.target.value })} />
        <Field name="display-name" label={t('account.displayName.label')} value={form.displayName} autoComplete="off" onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
      </div>
      {isSelf ? (
        <PasswordField name="current-password" label={t('account.password.current.label')} explain={t('account.password.current.hint')} value={passwords.current} autoComplete="current-password"
          error={about === 'current' ? refused?.message : undefined} onChange={(event) => setPasswords({ ...passwords, current: event.target.value })} />
      ) : null}
      <PasswordField name="new-password" label={t('account.password.next.label')} explain={t(isSelf ? 'account.password.next.hint.self' : 'account.password.next.hint.other')} value={passwords.next} autoComplete="new-password"
        placeholder={t('users.password.unchanged')} onChange={(event) => setPasswords({ ...passwords, next: event.target.value })} />
      {refused && !about ? <PageNotice box tone="critical">{refused.message}</PageNotice> : null}
    </FormDialog>
  )
}

/** On a phone, the fields of its sheet with their own button. */
export function AccountForm(props: AccountFormProps) {
  const t = useTranslate()
  const { isSelf } = props
  const { form, setForm, passwords, setPasswords, canSubmit, submit, done, busy, refused } = useAccountForm(props)
  const error = refused?.message ?? null

  return (
    <form onSubmit={(event) => { event.preventDefault(); submit() }} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('account.username.label')}
          kind="code"
          icon={<UserRound size={16} />}
          value={form.username}
          onChange={(event) => setForm({ ...form, username: event.target.value })}
          hint={t('account.username.hint')}
        />
        <Field
          label={t('account.displayName.label')}
          value={form.displayName}
          onChange={(event) => setForm({ ...form, displayName: event.target.value })}
        />
      </div>

      {isSelf ? (
        <Field
          label={t('account.password.current.label')}
          type="password"
          icon={<KeyRound size={16} />}
          value={passwords.current}
          onChange={(event) => setPasswords({ ...passwords, current: event.target.value })}
          hint={t('account.password.current.hint')}
          autoComplete="current-password"
        />
      ) : null}

      <Field
        label={t('account.password.next.label')}
        type="password"
        icon={<KeyRound size={16} />}
        value={passwords.next}
        onChange={(event) => setPasswords({ ...passwords, next: event.target.value })}
        hint={
          isSelf
            ? t('account.password.next.hint.self')
            : t('account.password.next.hint.other')
        }
        autoComplete="new-password"
      />

      {error ? <Banner>{error}</Banner> : null}
      {done && !error ? <Banner tone="positive">{done}</Banner> : null}

      <Button type="submit" disabled={!canSubmit} className="self-start">
        {busy ? t('account.save.pending') : t('account.save.action')}
      </Button>
    </form>
  )
}
