import { ContextMenuItem, ContextMenuSeparator, ContextMenuSub, MenuItem, MenuSeparator, MenuSub } from './ui'

/** The same entries under a key (« … », a name) and under a right click, which are menus of two makes. */
export const MENU_KITS = {
  menu: { Item: MenuItem, Sub: MenuSub, Separator: MenuSeparator },
  context: { Item: ContextMenuItem, Sub: ContextMenuSub, Separator: ContextMenuSeparator },
} as const
export type MenuKit = keyof typeof MENU_KITS
