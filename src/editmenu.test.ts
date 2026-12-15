import { afterEach, describe, expect, test, vi } from 'vitest'

import { editMenuTemplate, type EditPlace } from './editmenu'
import { setUiLanguage } from './i18n'

const all = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }
const place = (over: Partial<EditPlace> = {}): EditPlace => ({ isEditable: true, selectionText: '', editFlags: all, ...over })
const act = () => ({ cut: vi.fn(), copy: vi.fn(), paste: vi.fn(), selectAll: vi.fn() })

describe('the right click menu', () => {
  afterEach(() => setUiLanguage('en'))

  test('a text field gets Cut, Copy, Paste and Select all', () => {
    const items = editMenuTemplate(place(), act())
    expect(items.map(i => i.label ?? i.type)).toEqual(['Cut', 'Copy', 'Paste', 'separator', 'Select all'])
  })

  test('a password field pastes but never copies', () => {
    const items = editMenuTemplate(place({ editFlags: { ...all, canCut: false, canCopy: false } }), act())
    expect(items.filter(i => i.enabled).map(i => i.label)).toEqual(['Paste', 'Select all'])
  })

  test('Paste pastes', () => {
    const a = act()
    const paste = editMenuTemplate(place(), a).find(i => i.label === 'Paste')
    ;(paste?.click as () => void)()
    expect(a.paste).toHaveBeenCalledOnce()
  })

  test('a selection outside a field offers Copy alone, the rest of a page nothing', () => {
    expect(editMenuTemplate(place({ isEditable: false, selectionText: 'hello' }), act()).map(i => i.label)).toEqual(['Copy'])
    expect(editMenuTemplate(place({ isEditable: false }), act())).toEqual([])
  })

  test('in the interface language', () => {
    setUiLanguage('ru')
    expect(editMenuTemplate(place(), act())[2]?.label).toBe('Вставить')
  })
})
