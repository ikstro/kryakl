// The translation over the selection (tipwindow.ts): only the translation, as
// the card draws it (render.ts), Fast's draft swept into the accurate one
// sentence by sentence (sweep.ts), and a quiet line when Groq made it or Fast
// stood in. It takes no click and no key: the main process says what to draw,
// and this page says how big it is, so the window fits it.

import { t } from '../i18n'
import type { TipView, ToHost, ToView, TutorHost } from '../protocol'
import { textOutHtml } from '../render'
import { dwmFlag, el, html } from './dom'
import { lucide } from './lucide'
import { updateSentences } from './sweep'

declare global {
  interface Window {
    tutorHost: TutorHost
  }
}

dwmFlag()

const post = (message: ToHost) => window.tutorHost.post(message)
const root = document.getElementById('root') as HTMLDivElement
const out = el('div', { class: 'out' })
const foot = el('div', { class: 'foot' })
root.replaceChildren(out, foot)

/** The translation drawn, as its markup: the same again changes nothing, so a sweep under way goes on. */
let drawn = ''

function paint(view: TipView | null): void {
  if (!view) {
    drawn = ''
    root.hidden = true
    out.replaceChildren()
    foot.replaceChildren()
    return
  }
  root.hidden = false
  const markup = view.lines.length > 0 ? textOutHtml(view.lines) : ''
  if (!markup) {
    drawn = ''
    out.replaceChildren(...(view.waiting ? [el('p', { class: 'waiting' }, '…')] : []))
  } else if (markup !== drawn) {
    const next = html(markup)
    if (!drawn || !updateSentences(out, next, () => undefined)) out.replaceChildren(next)
    drawn = markup
  }
  const parts: (Node | string)[] = []
  if (view.cut) parts.push(t('tip.cut'))
  if (view.note) parts.push(el('span', { class: 'amber' }), view.note)
  else if (view.groq && markup) parts.push(lucide('cloud'), t('tip.byGroq'))
  foot.replaceChildren(...parts.map(p => (typeof p === 'string' ? el('span', {}, p) : p)))
}

window.addEventListener('message', (event: MessageEvent<ToView>) => {
  if (event.source !== window) return
  if (event.data.type === 'tip') paint(event.data.view)
})

/** A tip taller than the window allows (40 % of the screen) fades out at its foot. */
function fadeIfCut(): void {
  document.documentElement.classList.toggle('over', !root.hidden && root.getBoundingClientRect().height > window.innerHeight + 1)
}

// The window is as big as the tip.
new ResizeObserver(() => {
  fadeIfCut()
  if (root.hidden) return
  const box = root.getBoundingClientRect()
  post({ type: 'tipSize', width: box.width, height: box.height })
}).observe(root)
window.addEventListener('resize', fadeIfCut)

post({ type: 'tipReady' })
