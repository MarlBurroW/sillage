import { useId, useState, type ComponentProps } from 'react'
import {
  MAX_ACTION_COMMAND_CHARS,
  MAX_ACTION_DESCRIPTION_CHARS,
  MAX_ACTION_LABEL_CHARS,
  MAX_ACTION_SUBDIR_CHARS,
  MAX_ACTION_URL_CHARS,
  actionSubdirSchema,
  actionUrlSchema,
  type ProjectActionDto,
  type ProjectActionKind,
} from '@sillage/protocol'
import { useCreateAction, useUpdateAction } from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { fieldAttributes } from '../../lib/field-kind'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, Field, FieldError, FieldLabel, Input, PageNotice, Segmented, TextArea, cx } from '../ui'
import * as Sheet from '../ui/Sheet'

export interface ActionDialogProps {
  projectId: string
  /** Absent during creation. */
  action?: ProjectActionDto
  onClose: () => void
}

/** Create/edit actions. Saving counts as review: agent proposals edited by users become approved. */
export function ActionDialog(props: ActionDialogProps) {
  const form = useActionForm(props)
  return usePhoneLayout() ? <PhoneActionDialog {...props} form={form} /> : <DeskActionDialog {...props} form={form} />
}

/** What is typed, whether it can be saved, and saving it: the window of a phone and the other share it. */
function useActionForm({ projectId, action, onClose }: ActionDialogProps) {
  const create = useCreateAction(projectId)
  const update = useUpdateAction()
  const mutation = action ? update : create

  const [label, setLabel] = useState(action?.label ?? '')
  const [kind, setKind] = useState<ProjectActionKind>(action?.kind ?? 'task')
  const [command, setCommand] = useState(action?.command ?? '')
  const [description, setDescription] = useState(action?.description ?? '')
  const [subdir, setSubdir] = useState(action?.subdir ?? '')
  const [url, setUrl] = useState(action?.url ?? '')

  const subdirValid = actionSubdirSchema.safeParse(subdir).success
  const urlValid = actionUrlSchema.safeParse(url).success
  const valid = label.trim() !== '' && command.trim() !== '' && subdirValid && (kind !== 'service' || urlValid)

  const submit = () => {
    if (!valid) return
    // Tasks have no URL: switching from service removes it.
    const body = { label, kind, command, description, subdir, url: kind === 'service' ? url : '' }
    if (action) update.mutate({ id: action.id, ...body }, { onSuccess: onClose })
    else create.mutate(body, { onSuccess: onClose })
  }

  return {
    label, setLabel, kind, setKind, command, setCommand, description, setDescription, subdir, setSubdir, url, setUrl,
    subdirValid, urlValid, valid, submit, mutation,
  }
}

type ActionForm = ReturnType<typeof useActionForm>

/** On larger screens: what one has to fill first, a choice in one line, its meaning in a hint. */
function DeskActionDialog({ action, onClose, form }: ActionDialogProps & { form: ActionForm }) {
  const t = useTranslate()
  const commandId = useId()
  const missing = !form.label.trim() ? { text: t('actions.form.needsLabel'), field: 'action-label' }
    : !form.command.trim() ? { text: t('actions.form.needsCommand'), field: commandId } : null
  return (
    <FormDialog open onOpenChange={(next) => { if (!next) onClose() }} title={t(action ? 'actions.form.editTitle' : 'actions.form.createTitle')} submitLabel={t(action ? 'actions.form.save' : 'actions.form.create')}
      busy={form.mutation.isPending} missing={missing} submitDisabled={!form.valid} onSubmit={form.submit}>
      <Field name="action-label" label={t('actions.form.label')} placeholder={t('actions.form.labelPlaceholder')} maxLength={MAX_ACTION_LABEL_CHARS} value={form.label} onChange={(event) => form.setLabel(event.target.value)} />
      <div>
        <FieldLabel hint={<><b className="font-medium text-ink">{t('actions.kind.task')}</b><br />{t('actions.kind.taskHint')}<br /><b className="mt-2 inline-block font-medium text-ink">{t('actions.kind.service')}</b><br />{t('actions.kind.serviceHint')}</>}>{t('actions.form.kind')}</FieldLabel>
        <Segmented fill label={t('actions.form.kind')} value={form.kind} onChange={form.setKind} options={[{ value: 'task', label: t('actions.kind.task') }, { value: 'service', label: t('actions.kind.service') }]} />
      </div>
      <div>
        <FieldLabel htmlFor={commandId} hint={t('actions.form.commandHint')}>{t('actions.form.command')}</FieldLabel>
        <TextArea id={commandId} code rows={3} maxLength={MAX_ACTION_COMMAND_CHARS} value={form.command} placeholder={form.kind === 'service' ? 'pnpm dev' : 'pnpm test'} onChange={(event) => form.setCommand(event.target.value)} />
      </div>
      <HintedField label={t('actions.form.subdir')} kind="code" placeholder="apps/web" hint={t('actions.form.subdirHint')} error={form.subdirValid ? undefined : t('actions.form.subdirInvalid')}
        maxLength={MAX_ACTION_SUBDIR_CHARS} value={form.subdir} onChange={(event) => form.setSubdir(event.target.value)} />
      {form.kind === 'service' ? (
        <HintedField label={t('actions.form.url')} kind="url" placeholder="http://localhost:{port}" hint={t('actions.form.urlHint')} error={form.urlValid ? undefined : t('actions.form.urlInvalid')}
          maxLength={MAX_ACTION_URL_CHARS} value={form.url} onChange={(event) => form.setUrl(event.target.value)} />
      ) : null}
      <Field label={t('actions.form.description')} placeholder={t('actions.form.descriptionPlaceholder')} maxLength={MAX_ACTION_DESCRIPTION_CHARS} value={form.description} onChange={(event) => form.setDescription(event.target.value)} />
      {form.mutation.isError ? <PageNotice box tone="critical">{form.mutation.error.message}</PageNotice> : null}
    </FormDialog>
  )
}

/** Its explanation waits behind its name, what is wrong stands under it. */
function HintedField({ label, hint, error, ...props }: ComponentProps<typeof Input> & { label: string; hint: string; error?: string }) {
  const id = useId()
  return (
    <div className="desk-control">
      <FieldLabel htmlFor={id} hint={hint}>{label}</FieldLabel>
      <Input {...props} id={id} invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </div>
  )
}

function PhoneActionDialog({ action, onClose, form }: ActionDialogProps & { form: ActionForm }) {
  const t = useTranslate()
  const commandId = useId()
  const { label, setLabel, kind, setKind, command, setCommand, description, setDescription, subdir, setSubdir, url, setUrl, subdirValid, urlValid, valid, submit, mutation } = form

  const kinds: { value: ProjectActionKind; label: string; hint: string }[] = [
    { value: 'task', label: t('actions.kind.task'), hint: t('actions.kind.taskHint') },
    { value: 'service', label: t('actions.kind.service'), hint: t('actions.kind.serviceHint') },
  ]

  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content width="35rem" busy={mutation.isPending}>
        <Sheet.Header title={t(action ? 'actions.form.editTitle' : 'actions.form.createTitle')} busy={mutation.isPending} />

        <form className="flex min-h-0 flex-auto flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
          <Sheet.Body className="flex flex-col gap-5">
            <Field
              label={t('actions.form.label')}
              placeholder={t('actions.form.labelPlaceholder')}
              maxLength={MAX_ACTION_LABEL_CHARS}
              value={label}
              autoFocus={!action}
              onChange={(event) => setLabel(event.target.value)}
            />

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm font-medium text-ink-soft">{t('actions.form.kind')}</legend>
              <div role="radiogroup" aria-label={t('actions.form.kind')} className="flex gap-1 rounded-md border border-line bg-sunken p-1">
                {kinds.map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    role="radio"
                    aria-checked={kind === entry.value}
                    onClick={() => setKind(entry.value)}
                    className={cx(
                      'min-h-9 flex-1 rounded px-2 text-sm transition-colors',
                      kind === entry.value ? 'bg-surface-high font-medium text-ink' : 'text-ink-faint hover:text-ink-soft',
                    )}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-ink-faint">{kinds.find((entry) => entry.value === kind)?.hint}</p>
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={commandId} className="text-sm font-medium text-ink-soft">
                {t('actions.form.command')}
              </label>
              <textarea
                {...fieldAttributes('code')}
                id={commandId}
                rows={3}
                maxLength={MAX_ACTION_COMMAND_CHARS}
                value={command}
                placeholder={kind === 'service' ? 'pnpm dev' : 'pnpm test'}
                onChange={(event) => setCommand(event.target.value)}
                className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-[0.8125rem] text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent"
              />
              <p className="text-xs text-ink-faint">{t('actions.form.commandHint')}</p>
            </div>

            <Field
              label={t('actions.form.subdir')}
              kind="code"
              placeholder="apps/web"
              hint={t('actions.form.subdirHint')}
              error={subdirValid ? undefined : t('actions.form.subdirInvalid')}
              maxLength={MAX_ACTION_SUBDIR_CHARS}
              value={subdir}
              onChange={(event) => setSubdir(event.target.value)}
            />

            {kind === 'service' ? (
              <Field
                label={t('actions.form.url')}
                kind="url"
                placeholder="http://localhost:{port}"
                hint={t('actions.form.urlHint')}
                error={urlValid ? undefined : t('actions.form.urlInvalid')}
                maxLength={MAX_ACTION_URL_CHARS}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
            ) : null}

            <Field
              label={t('actions.form.description')}
              placeholder={t('actions.form.descriptionPlaceholder')}
              maxLength={MAX_ACTION_DESCRIPTION_CHARS}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />

            {mutation.isError ? <Banner>{mutation.error.message}</Banner> : null}
          </Sheet.Body>

          <Sheet.Footer>
            <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!valid || mutation.isPending}>
              {t(action ? 'actions.form.save' : 'actions.form.create')}
            </Button>
          </Sheet.Footer>
        </form>
      </Sheet.Content>
    </Sheet.Root>
  )
}
