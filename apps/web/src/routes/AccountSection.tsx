import { AtSign, KeyRound, Lock, ShieldCheck, UserRound } from 'lucide-react'
import { useState } from 'react'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useUpdateUser } from '../lib/users'
import { usePhoneLayout } from '../lib/viewport'
import { PASSWORD_MIN } from '../components/AccountForm'
import { Badge, Banner, Field, FieldRow, Input, PasswordField, Tag } from '../components/ui'
import { PhoneSignOut } from '../components/phone/PhoneSignOut'
import { SettingsForm, SettingsHeader, SettingsStack } from '../components/settings/SettingsKit'

/**
 * Settings › Account: identity and password as two forms, each saved on its own, so changing a
 * name never asks for the password and a failed password change leaves the name alone.
 * Administrators edit other accounts through AccountForm in Settings › Users.
 */
export function AccountSection() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const phone = usePhoneLayout()

  return (
    <SettingsStack>
      <SettingsHeader
        title={t('settings.section.account')}
        description={t('account.section.description')}
        // Beside the title rather than between it and the card: the role applies to the whole
        // account, and a badge alone on its own row stretched to full width.
        badge={
          user?.isAdmin ? phone ? (
            <Badge tone="accent" icon={<ShieldCheck size={11} />}>
              {t('users.badge.admin')}
            </Badge>
          ) : <Tag>{t('users.badge.admin')}</Tag> : null
        }
      />
      {user ? (
        <>
          <IdentityForm userId={user.id} username={user.username} displayName={user.displayName} />
          <PasswordForm userId={user.id} />
        </>
      ) : null}
      <PhoneSignOut />
    </SettingsStack>
  )
}

function IdentityForm({ userId, username, displayName }: { userId: string; username: string; displayName: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateUser()
  const [form, setForm] = useState({ username, displayName })
  const [done, setDone] = useState(false)
  const dirty = form.username !== username || form.displayName !== displayName
  const error = update.error instanceof ApiRequestError ? update.error.message : null
  // Only a refused username can be put on one of the two fields for sure.
  const aboutName = !(update.variables && 'username' in update.variables)
  return (
    <SettingsForm
      title={t('account.identity.title')}
      rows={!phone}
      dirty={dirty}
      busy={update.isPending}
      invalid={!form.username.trim() || !form.displayName.trim()}
      onReset={() => { setForm({ username, displayName }); update.reset() }}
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
      extra={phone && done && !dirty && !error ? <span className="text-xs text-positive">{t('account.updated')}</span> : null}
    >
      {phone ? <>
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
      </> : <>
        <FieldRow icon={<UserRound size={16} />} label={t('account.displayName.label')} error={dirty && aboutName ? error : null}>
          <Input value={form.displayName} autoComplete="name" onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
        </FieldRow>
        <FieldRow icon={<AtSign size={16} />} label={t('account.username.label')} hint={t('account.username.hint')} error={dirty && !aboutName ? error : null}>
          <Input value={form.username} autoComplete="username" autoCapitalize="none" spellCheck={false} onChange={(event) => setForm({ ...form, username: event.target.value })} />
        </FieldRow>
      </>}
    </SettingsForm>
  )
}

/** Self-service requires the current password so unlocked screens cannot allow account takeover. */
function PasswordForm({ userId }: { userId: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateUser()
  const [passwords, setPasswords] = useState({ current: '', next: '' })
  const [done, setDone] = useState(false)
  const [left, setLeft] = useState(false)
  const dirty = passwords.current.length > 0 || passwords.next.length > 0
  const refused = update.error instanceof ApiRequestError ? update.error : null
  const error = refused?.message ?? null
  const short = left && passwords.next.length > 0 && passwords.next.length < PASSWORD_MIN
  return (
    <SettingsForm
      title={t('account.password.title')}
      hint={phone ? t('account.password.hint') : undefined}
      rows={!phone}
      dirty={dirty}
      busy={update.isPending}
      invalid={passwords.next.length < PASSWORD_MIN || passwords.current.length === 0}
      onReset={() => { setPasswords({ current: '', next: '' }); setLeft(false); update.reset() }}
      onSubmit={() => {
        setDone(false)
        update.mutate(
          { id: userId, password: passwords.next, currentPassword: passwords.current },
          {
            onSuccess: () => {
              setPasswords({ current: '', next: '' })
              setLeft(false)
              setDone(true)
            },
          },
        )
      }}
      extra={phone && done && !dirty && !error ? <span className="text-xs text-positive">{t('account.password.changed')}</span> : null}
    >
      {phone ? <>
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
      </> : <>
        <FieldRow icon={<Lock size={16} />} label={t('account.password.current.label')} error={dirty && refused?.code === 'password_incorrect' ? error : null}>
          <PasswordField value={passwords.current} autoComplete="current-password" onChange={(event) => setPasswords({ ...passwords, current: event.target.value })} />
        </FieldRow>
        <FieldRow icon={<KeyRound size={16} />} label={t('account.password.next.label')} hint={t('account.password.hint')}
          error={short ? t('account.password.short', { count: PASSWORD_MIN }) : dirty && refused?.code !== 'password_incorrect' ? error : null}>
          <PasswordField value={passwords.next} autoComplete="new-password" placeholder={t('account.password.short', { count: PASSWORD_MIN })}
            onBlur={() => setLeft(true)} onChange={(event) => setPasswords({ ...passwords, next: event.target.value })} />
        </FieldRow>
      </>}
    </SettingsForm>
  )
}
