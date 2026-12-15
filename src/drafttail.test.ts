import { describe, expect, test } from 'vitest'
import { draftTail } from './drafttail'

describe('the preview past what Groq heard', () => {
  test('nothing from Groq yet: the whole preview is the draft', () => {
    expect(draftTail('', 'проверка на диктовке один два')).toBe('проверка на диктовке один два')
  })

  test('the seam found by Groq’s last words, though the words differ before it', () => {
    const groq = 'Проверка на диктовку: один, два, три.'
    const preview = 'проверка надиктовки один два три почему то остается сообщение'
    expect(draftTail(groq, preview)).toBe('почему то остается сообщение')
  })

  test('an ending heard otherwise still meets', () => {
    expect(draftTail('Я открыл документацию', 'я открыла документации и посмотрел')).toBe('и посмотрел')
  })

  test('no word alike: as many preview words as Groq heard', () => {
    expect(draftTail('alpha beta gamma', 'один два три четыре пять')).toBe('четыре пять')
  })

  test('Groq ahead of the preview: no draft', () => {
    expect(draftTail('один два три четыре', 'один два')).toBe('')
  })
})
