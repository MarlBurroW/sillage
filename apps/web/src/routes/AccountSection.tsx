import { KeyRound, ShieldCheck, UserRound } from 'lucide-react'
import { useState } from 'react'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useUpdateUser } from '../lib/users'
import { Badge, Banner, Field } from '../components/ui'
import { PhoneSignOut } from '../components/phone/PhoneSignOut'
import { SettingsForm, SettingsHeader } from '../components/settings/SettingsKit'

/**
 * Settings › Account: identity and password as two forms, each saved on its own, so changing a
 * name never asks for the password and a failed password change leaves the name alone.
 * Administrators edit other accounts through AccountForm in Settings › Users.
 */
export function AccountSection() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('settings.section.account')}
        description={t('account.section.description')}
        // Beside the title rather than between it and the card: the role applies to the whole
        // account, and a badge alone on its own row stretched to full width.
        badge={
          user?.isAdmin ? (
            <Badge tone="accent" icon={<ShieldCheck size={11} />}>
              {t('users.badge.admin')}
            </Badge>
          ) : null
        }
      />
      {user ? (
        <>
          <IdentityForm userId={user.id} username={user.username} displayName={user.displayName} />
          <PasswordForm userId={user.id} />
        </>
      ) : null}
      <PhoneSignOut />
    </div>
  )
}

function IdentityForm({ userId, username, displayName }: { userId: string; username: string; displayName: string }) {
  const t = useTranslate()
  const update = useUpdateUser()
  const [form, setForm] = useState({ username, displayName })
  const [done, setDone] = useState(false)
  const dirty = form.username !== username || form.displayName !== displayName
  const error = update.error instanceof ApiRequestError ? update.error.message : null
  return (
    <SettingsForm
      title={t('account.identity.title')}
      dirty={dirty}
      busy={update.isPending}
      invalid={!form.username.trim() || !form.displayName.trim()}
      onReset={() => setForm({ username, displayName })}
      onSubmit={() => {
        setDone(false)
        update.mutate(
          {
            id: userId,
            // Send only changed fields: unchanged identifiers would trigger uniqueness checks against themselves.
            ...(form.username !== username ? { username: form.username.trim() } : {}),
            ...(form.displayName !== displayName ? { displayName: form.displayName.trim() } : {}),
          },
          { onSuccess: () => setDone(true) },
        )
      }}
      extra={done && !dirty && !error ? <span className="text-xs text-positive">{t('account.updated')}</span> : null}
    >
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
      {error ? <Banner>{error}</Banner> : null}
    </SettingsForm>
  )
}

/** Self-service requires the current password so unlocked screens cannot allow account takeover. */
function PasswordForm({ userId }: { userId: string }) {
  const t = useTranslate()
  const update = useUpdateUser()
  const [passwords, setPasswords] = useState({ current: '', next: '' })
  const [done, setDone] = useState(false)
  const dirty = passwords.current.length > 0 || passwords.next.length > 0
  const error = update.error instanceof ApiRequestError ? update.error.message : null
  return (
    <SettingsForm
      title={t('account.password.title')}
      hint={t('account.password.hint')}
      dirty={dirty}
      busy={update.isPending}
      invalid={passwords.next.length < 8 || passwords.current.length === 0}
      onReset={() => setPasswords({ current: '', next: '' })}
      onSubmit={() => {
        setDone(false)
        update.mutate(
          { id: userId, password: passwords.next, currentPassword: passwords.current },
          {
            onSuccess: () => {
              setPasswords({ current: '', next: '' })
              setDone(true)
            },
          },
        )
      }}
      extra={done && !dirty && !error ? <span className="text-xs text-positive">{t('account.password.changed')}</span> : null}
    >
      <Field
        label={t('account.password.current.label')}
        type="password"
        icon={<KeyRound size={16} />}
        value={passwords.current}
        onChange={(event) => setPasswords({ ...passwords, current: event.target.value })}
        autoComplete="current-password"
      />
      <Field
        label={t('account.password.next.label')}
        type="password"
        icon={<KeyRound size={16} />}
        value={passwords.next}
        onChange={(event) => setPasswords({ ...passwords, next: event.target.value })}
        autoComplete="new-password"
      />
      {error ? <Banner>{error}</Banner> : null}
    </SettingsForm>
  )
}
