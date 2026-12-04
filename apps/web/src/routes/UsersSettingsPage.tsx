import { KeyRound, Pencil, Plus, ShieldCheck, ShieldOff, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import type { UserDto } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, Select } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { AccountForm } from '../components/AccountForm'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useCreateUser, useDeleteUser, useUpdateUser, useUsers, type CreateUserInput } from '../lib/users'

const EMPTY_FORM: CreateUserInput = {
  username: '',
  displayName: '',
  password: '',
  isAdmin: false,
}

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

/**
 * Instance account management.
 *
 * Reminder: accounts grant Sillage access, not isolation. All agents run as the same system
 * user and share your CLI credentials.
 */
export function UsersSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data: users } = useUsers(isAdmin)

  const createUser = useCreateUser()
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<CreateUserInput>(EMPTY_FORM)

  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('users.adminOnly.title')}
        description={t('users.adminOnly.description')}
      />
    )
  }

  const openForm = () => {
    setForm(EMPTY_FORM)
    createUser.reset()
    setAdding(true)
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('users.section.title')}
        description={t('users.section.description')}
        hint={t('users.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={openForm}>{t('users.create.open')}</Button>}
      />

      {users ? (
        <SettingsGroup title={t('users.existing.title')} count={users.length}>
          {users.map((user) => <UserRow key={user.id} user={user} isSelf={user.id === me?.id} />)}
        </SettingsGroup>
      ) : null}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('users.create.title')}
        submitLabel={createUser.isPending ? t('users.create.pending') : t('users.create.action')}
        busy={createUser.isPending}
        onSubmit={() => createUser.mutate(form, { onSuccess: () => setAdding(false) })}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('users.username.label')}
            icon={<UserRound size={16} />}
            value={form.username}
            onChange={(event) => setForm({ ...form, username: event.target.value })}
            autoCapitalize="none"
            autoCorrect="off"
            autoFocus
            required
          />
          <Field
            label={t('users.displayName.label')}
            value={form.displayName}
            onChange={(event) => setForm({ ...form, displayName: event.target.value })}
            required
          />
        </div>
        <Field
          label={t('users.password.label')}
          type="password"
          icon={<KeyRound size={16} />}
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          hint={t('users.password.hint')}
          autoComplete="new-password"
          required
        />
        <Select
          label={t('users.role.label')}
          value={form.isAdmin ? 'admin' : 'member'}
          onChange={(role) => setForm({ ...form, isAdmin: role === 'admin' })}
          options={[
            { value: 'member', label: t('users.role.member.label'), hint: t('users.role.member.hint') },
            { value: 'admin', label: t('users.role.admin.label'), icon: <ShieldCheck size={15} />, hint: t('users.role.admin.hint') },
          ]}
        />
        {errorOf(createUser.error) ? <Banner>{errorOf(createUser.error)}</Banner> : null}
      </FormDialog>
    </div>
  )
}

function UserRow({ user, isSelf }: { user: UserDto; isSelf: boolean }) {
  const t = useTranslate()
  const updateUser = useUpdateUser()
  const deleteUser = useDeleteUser()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const error = errorOf(updateUser.error) ?? errorOf(deleteUser.error)
  const counts = [
    t(user.ownedProjects > 1 ? 'users.count.projects.other' : 'users.count.projects.one', { count: user.ownedProjects }),
    t(user.ownedConversations > 1 ? 'users.count.conversations.other' : 'users.count.conversations.one', { count: user.ownedConversations }),
    t(user.activeSessions > 1 ? 'users.count.sessions.other' : 'users.count.sessions.one', { count: user.activeSessions }),
  ].join(' · ')

  return (
    <SettingsRow
      icon={<UserRound size={16} />}
      title={<>
        <span className="truncate">{user.displayName}</span>
        {user.isAdmin ? <Badge tone="accent" icon={<ShieldCheck size={11} />}>{t('users.badge.admin')}</Badge> : null}
        {isSelf ? <Badge>{t('users.badge.self')}</Badge> : null}
      </>}
      // A failed role change or deletion replaces the counts: it concerns this row only.
      detail={error ? <span className="text-critical">{error}</span> : <><span className="font-mono">{user.username}</span> · {counts}</>}
    >
      {/* Icon actions fit beside the title even on a phone, so none hides in a menu there. */}
      <IconButton label={t('users.edit.open')} onClick={() => setEditing(true)}><Pencil size={15} /></IconButton>
      <IconButton
        label={user.isAdmin ? t('users.role.remove') : t('users.role.promote')}
        disabled={updateUser.isPending}
        onClick={() => updateUser.mutate({ id: user.id, isAdmin: !user.isAdmin })}
      >
        {user.isAdmin ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}
      </IconButton>
      {/*
       * Disabled rather than absent for one's own account: the action exists but the server
       * rejects self-targeting.
       */}
      <IconButton label={t('users.delete.action')} disabled={isSelf || deleteUser.isPending} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      {/*
       * Same form as for one's own account, without current password: administrators reset
       * passwords without knowing them. It carries its own Save, so the window has no footer.
       */}
      <FormDialog open={editing} onOpenChange={setEditing} title={t('users.edit.title', { name: user.displayName })} footer={null}>
        <AccountForm
          userId={user.id}
          username={user.username}
          displayName={user.displayName}
          isSelf={isSelf}
          onDone={() => setEditing(false)}
        />
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('users.delete.confirm', { username: user.username })}
        confirmLabel={t('users.delete.action')}
        tone="critical"
        busy={deleteUser.isPending}
        onConfirm={() => deleteUser.mutate(user.id, { onSettled: () => setConfirming(false) })}
      >
        {t('users.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}
