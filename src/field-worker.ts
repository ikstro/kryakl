// A thread of the keyboard thread's (kbd-worker.ts) that asks the program in
// front about the field with the keyboard, through UI Automation (uia.ts): the
// program answers it itself, which can take a while, and the keyboard thread's
// hooks must never wait. Two run, each with one question, so a slow answer to
// one never holds up the other: whether the field is a password ('ask'), and
// where its text cursor is, for the layout badge ({ place }). workerData: the
// port to answer on and the keyboard thread to wake after each answer.

import { receiveMessageOnPort, workerData, type MessagePort } from 'node:worker_threads'

import koffi from 'koffi'

import type { FieldPlace } from './typist'
import { accessibleCaret, focusedField, focusedIsPassword, within } from './uia'
import { caretOf, focusOf, foreground } from './winkbd'

const { port, tid } = workerData as { port: MessagePort; tid: number }

const user32 = koffi.load('user32.dll')
const PostThreadMessageW = user32.func('bool __stdcall PostThreadMessageW(uint32 tid, uint32 msg, uintptr w, intptr l)')
/** The answer is on the port. */
const WM_APP_FIELD = 0x8002

function answer(message: unknown): void {
  port.postMessage(message)
  PostThreadMessageW(tid, WM_APP_FIELD, 0, 0)
}

/** The field with the keyboard now, its text cursor by the first way that gives one: Windows' own, the element's text, the window's for screen readers. */
function placeOf(id: number): FieldPlace {
  const front = foreground()
  const system = front.tid ? caretOf(front.tid) : undefined
  let field: ReturnType<typeof focusedField>
  try {
    field = focusedField()
  } catch {
    field = undefined
  }
  const hwnd = (front.tid ? focusOf(front.tid) : undefined) ?? front.hwnd
  // Windows' own cursor is only in a field, whatever the element says it is.
  if (system) return { id, field: field?.id || `window ${hwnd}`, caret: system, ...(field?.box ? { box: field.box } : {}), how: 'system' }
  if (!field || field.editable === false) return { id, field: '' }
  let told: ReturnType<typeof accessibleCaret>
  try {
    if (!field.caret || !field.editable) told = accessibleCaret(hwnd)
  } catch {
    told = undefined
  }
  if (told && !within(told, field.box)) told = undefined
  // An element that does not say whether it is typed into is a field when its window has a text cursor in it.
  if (!field.editable && !told) return { id, field: '' }
  const at = { id, field: field.id || `window ${hwnd}`, ...(field.box ? { box: field.box } : {}) }
  if (field.caret) return { ...at, caret: field.caret, how: 'text' }
  if (told) return { ...at, caret: told, how: 'accessible' }
  return field.box ? { ...at, how: 'field' } : at
}

port.on('message', (message: 'ask' | { place: number }) => {
  if (message === 'ask') {
    // null: the field would not say (no element with the keyboard, an error). Fixing goes on as it would
    // without the question; nothing typed there is learned (typist.ts FieldAnswer).
    let secret: boolean | null = null
    try {
      secret = focusedIsPassword() ?? null
    } catch {
      secret = null
    }
    return answer({ secret })
  }
  // Only the last question matters: those that waited behind a slow answer are dropped.
  let last = message
  for (let m = receiveMessageOnPort(port); m; m = receiveMessageOnPort(port)) last = m.message as { place: number }
  try {
    answer({ place: placeOf(last.place) })
  } catch {
    answer({ place: { id: last.place, field: '' } })
  }
})
