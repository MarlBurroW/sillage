import { useState } from 'react'
import { skillDescriptionSchema, skillNameSchema, type LibrarySkillDetailDto } from '@sillage/protocol'
import { keptUnder, useKeeping } from '../../lib/kept-text'
import { useUpdateLibrarySkill, useWriteSkillFile } from '../../lib/skill-library'
import { useEditorRevision } from './use-editor-revision'

interface Draft {
  name: string
  description: string
  body: string
}

/** What was not saved when the page was left. */
interface Written {
  draft: Partial<Draft>
  texts: Record<string, string>
}

/**
 * A skill being written: its name, its description, its instructions and its other files, as they are
 * typed. Held above both layouts and kept past the page: turning a tablet round loses nothing, nor
 * does a look at another page.
 */
export function useSkillEditor(skill: LibrarySkillDetailDto, canWrite: boolean) {
  const update = useUpdateLibrarySkill()
  const write = useWriteSkillFile()
  const written = `skill:${skill.id}`
  /** Only touched fields: unmodified fields follow the saved record. */
  const [draft, setDraft] = useState(() => keptUnder<Written>(written)?.draft ?? {})
  /** The other files that were touched, by path. One that is back to what is stored leaves. */
  const [texts, setTexts] = useState(() => keptUnder<Written>(written)?.texts ?? {})
  const [savingAll, setSavingAll] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const editor = useEditorRevision(skill.body, draft.body)

  const current: Draft = {
    name: draft.name ?? skill.name,
    description: draft.description ?? skill.description,
    body: draft.body ?? skill.body,
  }
  const changes: Partial<Draft> = {
    ...(current.name !== skill.name ? { name: current.name } : {}),
    ...(current.description.trim() !== skill.description ? { description: current.description.trim() } : {}),
    ...(current.body !== skill.body ? { body: current.body } : {}),
  }
  const dirty = Object.keys(changes).length > 0
  const valid = skillNameSchema.safeParse(current.name).success && skillDescriptionSchema.safeParse(current.description).success
  // A header nobody can read is written again whole, or not at all.
  const patch = skill.problem === 'skill_unreadable' && dirty ? { name: current.name, description: current.description.trim(), ...changes } : changes

  const save = () => {
    if (!canWrite || !dirty || !valid || update.isPending) return
    update.mutate({ id: skill.id, ...patch }, { onSuccess: () => setDraft({}) })
  }

  /** Discard drafts; restart the editor, which reads text only at mount. */
  const discard = () => {
    setDraft({})
    setTexts({})
    setFailure(null)
    editor.reset()
  }

  const setText = (path: string, text: string | null) => setTexts((previous) => {
    if (text !== null) return previous[path] === text ? previous : { ...previous, [path]: text }
    if (!(path in previous)) return previous
    const { [path]: _gone, ...rest } = previous
    return rest
  })

  const touched = Object.keys(texts)
  const anyDirty = dirty || touched.length > 0
  useKeeping(written, anyDirty ? { draft, texts } satisfies Written : undefined)
  /** Everything at once, in order: what is saved leaves the drafts, unless one went on typing. */
  const saveAll = async () => {
    if (!canWrite || savingAll || (dirty && !valid) || !(dirty || touched.length)) return
    setSavingAll(true)
    setFailure(null)
    try {
      if (dirty) {
        const sent = draft
        await update.mutateAsync({ id: skill.id, ...patch })
        setDraft((now) => Object.fromEntries(Object.entries(now).filter(([field, value]) => sent[field as keyof Draft] !== value)))
      }
      for (const [path, content] of Object.entries(texts)) {
        await write.mutateAsync({ id: skill.id, path, content })
        setTexts(({ [path]: now, ...rest }) => now === undefined || now === content ? rest : { ...rest, [path]: now })
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingAll(false)
    }
  }

  /** The way out of a damaged header: what the library knows of the skill, written in the file again. */
  const repair = () => {
    if (!canWrite || update.isPending) return
    setFailure(null)
    update.mutate({ id: skill.id, name: skill.name, ...(skill.problem === 'skill_unreadable' ? { description: current.description.trim() } : {}) }, {
      onSuccess: () => setDraft(({ name, body }) => ({ ...(name !== undefined && name !== skill.name ? { name } : {}), ...(body !== undefined ? { body } : {}) })),
      onError: (error) => setFailure(error.message),
    })
  }

  return {
    current, draft, setDraft, editor, dirty, valid, save, discard, update, repair,
    texts, setText, touched, saveAll, savingAll, failure,
    anyDirty,
  }
}

export type SkillEditor = ReturnType<typeof useSkillEditor>
