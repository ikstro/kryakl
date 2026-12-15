// The menu a right click opens in a text field or over a selection (2026-12-15, a person could not paste
// their Groq key: Electron shows no menu of its own, unlike a browser). Cut, Copy, Paste, Select all,
// in the interface's language; nothing over the rest of a page, which keeps its own clicks.
import type { MenuItemConstructorOptions } from 'electron'

import { t } from './i18n'

/** What Electron's 'context-menu' event says, the part this menu reads. */
export interface EditPlace {
  isEditable: boolean
  selectionText: string
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

export interface EditActions {
  cut(): void
  copy(): void
  paste(): void
  selectAll(): void
}

/** The menu's items, or none where it should not open. A password field's text cannot be copied or cut
 *  (Chromium's flags say so), only pasted into. */
export function editMenuTemplate(place: EditPlace, act: EditActions): MenuItemConstructorOptions[] {
  const f = place.editFlags
  if (place.isEditable) {
    return [
      { label: t('edit.cut'), enabled: f.canCut, click: () => act.cut() },
      { label: t('edit.copy'), enabled: f.canCopy, click: () => act.copy() },
      { label: t('edit.paste'), enabled: f.canPaste, click: () => act.paste() },
      { type: 'separator' },
      { label: t('edit.selectAll'), enabled: f.canSelectAll, click: () => act.selectAll() },
    ]
  }
  if (place.selectionText.trim() && f.canCopy) return [{ label: t('edit.copy'), click: () => act.copy() }]
  return []
}
