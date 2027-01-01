import type { ConversationDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { WALL_CARD_FIELDS, useWallCards } from '../../lib/wall-cards'
import { useConversationWorktree } from '../../lib/worktrees'
import { WallLineSettings } from './WallLineSettings'
import { WallTileInfo } from './WallTileInfo'

/** What the cards say of their session, previewed on one of the reader's own. */
export function WallCardSettings({ open, onOpenChange, sample }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  sample: ConversationDto | null
}) {
  const t = useTranslate()
  const tree = useConversationWorktree(open ? sample : null)
  const { items, save } = useWallCards()
  return (
    <WallLineSettings open={open} onOpenChange={onOpenChange} title={t('wall.cards.settings.title')} catalog={WALL_CARD_FIELDS} items={items} save={save}
      name={(key) => t(`wall.card.${key}`)}
      preview={
        <div className="wall-cards-preview" data-wall-cards-preview>
          {sample ? <><p className="truncate text-xs font-medium text-ink">{sample.title}</p><WallTileInfo conversation={sample} tree={tree} /></>
            : <span className="text-[0.6875rem] text-ink-faint">{t('wall.cards.settings.noSession')}</span>}
        </div>
      } />
  )
}
