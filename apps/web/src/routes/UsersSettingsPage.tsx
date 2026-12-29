import { Ellipsis, KeyRound, Pencil, Plus, ShieldCheck, ShieldOff, Trash2, UserRound, Users } from 'lucide-react'
import { useState } from 'react'
import type { UserDto } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, ContextMenuItem, ContextMenuSeparator, CutText, EmptyState, Field, IconButton, InfoHint, ListCard, ListRow, Menu, MenuItem, MenuSeparator, PageNotice, PageState, PasswordField, RowCause, Segmented, Select, Tag } from '../components/ui'
import * as Sheet from '../components/ui/Sheet'
import { FormDialog, HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { AccountDialog, AccountForm, PASSWORD_MIN } from '../components/AccountForm'
import { AdminOnly } from '../components/settings/AdminOnly'
import { ApiRequestError, refusalOf } from '../lib/api'
import { useAwaitedCount } from '../lib/awaited-count'
import { useCarriedState } from '../lib/carried-state'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useCreateUser, useDeleteUser, useUpdateUser, useUsers, type CreateUserInput } from '../lib/users'
import { usePhoneLayout } from '../lib/viewport'

const EMPTY_FORM: CreateUserInput = {
  username: '',
  displayName: '',
  password: '',
  isAdmin: false,
}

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
  const phone = usePhoneLayout()
  const query = useUsers(isAdmin)
  const { data: users } = query
  const count = useAwaitedCount('users', users?.length)

  const createUser = useCreateUser()
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<CreateUserInput>(EMPTY_FORM)

  if (!isAdmin && !phone) return <AdminOnly page={t('users.section.title')} text={t('users.adminOnly.description')} />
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

  if (!phone) return (
    <>
      <SettingsHeader title={t('users.section.title')} description={t('users.section.description')} hint={t('users.banner')} count={count}
        primary={{ icon: <Plus size={16} />, label: t('users.create.open'), onSelect: openForm }} />
      <PageState query={query} tall failed={t('users.loadError')} icon={<Users size={22} />}>
        {(accounts) => <ListCard aria-label={t('users.existing.title')}>{accounts.map((user) => <DeskUser key={user.id} user={user} isSelf={user.id === me?.id} />)}</ListCard>}
      </PageState>
      {adding ? <NewAccount form={form} setForm={setForm} onClose={() => setAdding(false)} /> : null}
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('users.section.title')}
        description={t('users.section.description')}
        hint={t('users.banner')}
        action={<HeaderAction icon={<Plus size={15} />} label={t('users.create.open')} onClick={openForm} />}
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
            kind="code"
            icon={<UserRound size={16} />}
            value={form.username}
            onChange={(event) => setForm({ ...form, username: event.target.value })}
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
        {refusalOf(createUser.error) ? <Banner>{refusalOf(createUser.error)}</Banner> : null}
      </FormDialog>
    </div>
  )
}

/** What an account holds, as far as there is some: its projects, its conversations, its devices signed in. */
function useHoldings() {
  const t = useTranslate()
  const many = (count: number, one: MessageKey, other: MessageKey) => count > 0 ? t(count > 1 ? other : one, { count }) : null
  return (user: UserDto) => ({
    owned: [
      many(user.ownedProjects, 'users.count.projects.one', 'users.count.projects.other'),
      many(user.ownedConversations, 'users.count.conversations.one', 'users.count.conversations.other'),
    ].filter((part) => part !== null),
    sessions: many(user.activeSessions, 'users.count.sessions.one', 'users.count.sessions.other'),
  })
}

/** What is open about an account, whichever of the two rows opened it. */
const useUserWindow = (user: UserDto) => useCarriedState<'edit' | 'delete' | null>(`user.open:${user.id}`, null)

function DeskUser({ user, isSelf }: { user: UserDto; isSelf: boolean }) {
  const t = useTranslate()
  const role = useUpdateUser()
  const remove = useDeleteUser()
  const [open, setOpen] = useUserWindow(user)
  const { owned, sessions } = useHoldings()(user)
  const about = [user.username, ...(owned.length ? owned : [t('users.none')]), sessions].filter(Boolean).join(', ')
  const error = role.error ?? remove.error
  // The server refuses both on one's own account: another administrator does it.
  const actions = isSelf ? null : (Item: typeof MenuItem | typeof ContextMenuItem, Line: typeof MenuSeparator | typeof ContextMenuSeparator) => <>
    <Item icon={user.isAdmin ? <ShieldOff size={16} /> : <ShieldCheck size={16} />} disabled={role.isPending} onSelect={() => role.mutate({ id: user.id, isAdmin: !user.isAdmin })}>
      {t(user.isAdmin ? 'users.role.remove.long' : 'users.role.promote.long')}
    </Item>
    <Line />
    <Item tone="critical" icon={<Trash2 size={16} />} disabled={remove.isPending} onSelect={() => { remove.reset(); setOpen('delete') }}>{t('users.delete.menu')}</Item>
  </>
  return (
    <>
      <ListRow
        icon={<span className="desk-initial">{[...user.displayName.trim()][0]?.toLocaleUpperCase()}</span>}
        title={user.displayName}
        tag={<>
          {isSelf ? <Tag>{t('users.badge.self')}</Tag> : null}
          {user.isAdmin ? <Tag tone="accent">{t('users.badge.admin')}</Tag> : null}
        </>}
        detail={<CutText text={about} />}
        onClick={() => setOpen('edit')}
        menu={actions?.(ContextMenuItem, ContextMenuSeparator)}
        trailing={<>
          <IconButton size="sm" label={t('users.edit.open')} onClick={() => setOpen('edit')}><Pencil size={16} /></IconButton>
          {actions ? <Menu trigger={<IconButton size="sm" label={t('users.actions', { name: user.displayName })}><Ellipsis size={16} /></IconButton>}>{actions(MenuItem, MenuSeparator)}</Menu>
            // The pencils of all the lines stand under one another.
            : <span data-glyph="" />}
        </>}
        below={error ? <RowCause live tone="critical">{error.message}</RowCause> : null} />
      <AccountDialog open={open === 'edit'} onOpenChange={() => setOpen(null)} userId={user.id} username={user.username} displayName={user.displayName} isSelf={isSelf} />
      {owned.length > 0 ? (
        <FormDialog open={open === 'delete'} onOpenChange={() => setOpen(null)} width="question" title={t('users.delete.owns', { name: user.displayName })}
          footer={<Sheet.Footer><Button variant="secondary" onClick={() => setOpen(null)}>{t('common.close')}</Button></Sheet.Footer>}>
          <p>{t('users.delete.owns.text', { what: owned.join(', ') })}</p>
        </FormDialog>
      ) : (
        <ConfirmDialog open={open === 'delete'} onOpenChange={() => setOpen(null)} title={t('users.delete.title', { name: user.displayName })} confirmLabel={t('users.delete.action')} tone="critical" busy={remove.isPending}
          onConfirm={() => remove.mutate(user.id, { onSettled: () => setOpen(null) })}>
          <p>{t('users.delete.text')}</p>
          {sessions ? <p>{t('users.delete.sessions')}</p> : null}
        </ConfirmDialog>
      )}
    </>
  )
}

/** `form` is the page's: the window of a phone, the other face of this one, writes in the same. */
function NewAccount({ form, setForm, onClose }: { form: CreateUserInput; setForm: (form: CreateUserInput) => void; onClose: () => void }) {
  const t = useTranslate()
  const create = useCreateUser()
  const taken = create.error instanceof ApiRequestError && create.error.code === 'username_taken' ? create.error.message : undefined
  const name = form.displayName.trim() || form.username.trim()
  return (
    <FormDialog open onOpenChange={onClose} title={t('users.create.title')} submitLabel={t('users.create.action')} busy={create.isPending}
      missing={!form.username.trim() ? { text: t('users.missing.username'), field: 'username' }
        : !form.password ? { text: t('users.missing.password'), field: 'new-password' }
          : form.password.length < PASSWORD_MIN ? { text: t('account.password.short', { count: PASSWORD_MIN }), field: 'new-password' } : null}
      onSubmit={() => create.mutate({ ...form, displayName: name }, { onSuccess: onClose })}>
      <div className="grid grid-cols-2 gap-4">
        <Field name="username" label={t('users.username.label')} explain={t('account.username.hint')} value={form.username} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus error={taken}
          onChange={(event) => setForm({ ...form, username: event.target.value })} />
        <Field name="display-name" label={t('users.displayName.label')} value={form.displayName} placeholder={form.username} autoComplete="off" onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
      </div>
      <PasswordField name="new-password" label={t('users.password.label')} value={form.password} autoComplete="new-password" placeholder={t('account.password.short', { count: PASSWORD_MIN })}
        onChange={(event) => setForm({ ...form, password: event.target.value })} />
      <div className="flex items-center justify-between gap-4">
        <span className="desk-label mb-0">{t('users.role.label')}<InfoHint label={t('users.role.label')}>{t('users.role.hint')}</InfoHint></span>
        <Segmented label={t('users.role.label')} value={form.isAdmin ? 'admin' : 'member'} onChange={(role) => setForm({ ...form, isAdmin: role === 'admin' })}
          options={[{ value: 'member', label: t('users.role.member.label') }, { value: 'admin', label: t('users.role.admin.label') }]} />
      </div>
      {create.error && !taken ? <PageNotice box tone="critical">{create.error.message}</PageNotice> : null}
    </FormDialog>
  )
}

function UserRow({ user, isSelf }: { user: UserDto; isSelf: boolean }) {
  const t = useTranslate()
  const updateUser = useUpdateUser()
  const deleteUser = useDeleteUser()
  const [open, setOpen] = useUserWindow(user)

  const error = refusalOf(updateUser.error) ?? refusalOf(deleteUser.error)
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
      <IconButton label={t('users.edit.open')} onClick={() => setOpen('edit')}><Pencil size={15} /></IconButton>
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
      <IconButton label={t('users.delete.action')} disabled={isSelf || deleteUser.isPending} onClick={() => setOpen('delete')} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      {/*
       * Same form as for one's own account, without current password: administrators reset
       * passwords without knowing them. It carries its own Save, so the window has no footer.
       */}
      <FormDialog open={open === 'edit'} onOpenChange={() => setOpen(null)} title={t('users.edit.title', { name: user.displayName })} footer={null}>
        <AccountForm
          userId={user.id}
          username={user.username}
          displayName={user.displayName}
          isSelf={isSelf}
          onDone={() => setOpen(null)}
        />
      </FormDialog>

      <ConfirmDialog
        open={open === 'delete'}
        onOpenChange={() => setOpen(null)}
        title={t('users.delete.confirm', { username: user.username })}
        confirmLabel={t('users.delete.action')}
        tone="critical"
        busy={deleteUser.isPending}
        onConfirm={() => deleteUser.mutate(user.id, { onSettled: () => setOpen(null) })}
      >
        {t('users.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}
