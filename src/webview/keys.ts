// Models › Groq (2026-11-23, the owner: Settings › Service keys "относится к моделям"): Groq's key,
// what goes there, the day's use and what leaves the computer; and Hugging Face's key, shown on Who
// spoke when, the one place it serves. Each key is entered in one place. A key typed here goes to
// main at once and the field is emptied; the page only ever learns its last four letters back.

import { t } from '../i18n'
import type { AppView, Settings } from '../protocol'
import { usageLines } from '../remote/usagetext'
import { el } from './dom'
import { hfKeyRows } from './speech'
import { aside, btn, card, grp, link, linkBtn, post, row, toggleCard, warn } from './ui'

const GROQ_KEYS = 'https://console.groq.com/keys'
const GROQ_BILLING = 'https://console.groq.com/settings/billing'
const GROQ_PRIVACY = 'https://groq.com/privacy-policy'
const DEEPINFRA_KEYS = 'https://deepinfra.com/dash/api_keys'
const DEEPINFRA_BILLING = 'https://deepinfra.com/dash/billing'
const DEEPINFRA_PRIVACY = 'https://docs.deepinfra.com/account/data-privacy'

/** "Replace" was tapped: the field comes back over a saved key, per service. */
const replacing: Record<'groq' | 'deepinfra', boolean> = { groq: false, deepinfra: false }

/** DeepInfra's prices (deepinfra.com, 2026-12-16), dollars: a minute of sound per Whisper, a million tokens of gpt-oss-120b in and out together (about). */
const DEEPINFRA_MINUTE: Readonly<Record<string, number>> = { 'whisper-large-v3': 0.00045, 'whisper-large-v3-turbo': 0.0002 }
const DEEPINFRA_TOKENS = 0.1

/** What DeepInfra was paid in the last 24 hours, about: its sound by the minute, its words by the token. */
export function deepinfraCost(usage: AppView['keys']['deepinfraUsage']): number {
  let dollars = 0
  for (const u of usage) dollars += (u.day.seconds / 60) * (DEEPINFRA_MINUTE[u.model] ?? 0.0002) + (u.day.tokens / 1e6) * DEEPINFRA_TOKENS
  return dollars
}

/** The free day spent, per model used today: requests, and the sound or the words. */
function usageRows(v: AppView): HTMLElement[] {
  const lines = usageLines(v.keys.usage)
  if (!lines.length) return [row(t('apikeys.usageNone'), [t('apikeys.usageNoneNote')], null)]
  return lines.map(u => row(u.job, [u.line, ...(u.left ? [u.left] : [])], null))
}

/** The key's line: saved (its last four letters and how its check went), or the field to paste one into. */
function groqKeyRow(v: AppView): HTMLElement[] {
  return keyRow(v, 'groq')
}

function keyRow(v: AppView, service: 'groq' | 'deepinfra'): HTMLElement[] {
  const k = v.keys[service]
  const label = service === 'groq' ? t('apikeys.groqKey') : t('apikeys.deepinfraKey')
  const state = k.check === 'checking' ? t('apikeys.checking') : k.check === 'bad' ? t('apikeys.bad') : k.check === 'offline' ? t('apikeys.offline') : k.check === 'ok' ? t('apikeys.works') : ''
  if (k.set && !replacing[service]) {
    return [
      row(
        label,
        [el('small', { class: k.check === 'bad' ? 'kstate bad' : k.check === 'ok' ? 'kstate ok' : 'kstate' }, t('apikeys.saved', { tail: k.tail ?? '' }), state ? ` · ${state}` : '')],
        el(
          'span',
          { class: 'kchg' },
          linkBtn(t('apikeys.checkAgain'), () => post({ type: 'checkKey', service })),
          linkBtn(t('apikeys.replace'), () => {
            replacing[service] = true
            redraw()
          }),
          linkBtn(t('apikeys.delete'), () => post({ type: 'removeKey', service })),
        ),
      ),
    ]
  }
  const field = el('input', {
    type: 'password',
    class: 'field wide',
    placeholder: service === 'groq' ? 'gsk_…' : '…',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': label,
  })
  const send = () => {
    const key = field.value.trim()
    if (!key) return field.focus()
    // Out of the page at once: main checks it with the service and keeps it encrypted.
    field.value = ''
    replacing[service] = false
    post({ type: 'saveKey', service, key })
  }
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') send()
    if (event.key === 'Escape' && replacing[service]) {
      event.preventDefault()
      replacing[service] = false
      redraw()
    }
  })
  const note = k.check === 'checking' ? t('apikeys.checking') : k.check === 'bad' ? t('apikeys.bad') : t('apikeys.notSaved')
  const save = el('span', { class: 'kline' }, el('span', { class: 'kchg' }, field, btn(t('apikeys.save'), send, 'primary')))
  if (service === 'deepinfra') {
    return [
      row(label, [el('small', { class: k.check === 'bad' ? 'kstate bad' : 'kstate' }, note)], null),
      el(
        'ol',
        { class: 'steps' },
        el('li', {}, link(DEEPINFRA_KEYS, t('apikeys.diStep1')), t('apikeys.diStep1Rest')),
        el('li', {}, link(DEEPINFRA_BILLING, t('apikeys.diStep2')), t('apikeys.diStep2Rest')),
        el('li', {}, t('apikeys.diStep3'), save),
      ),
    ]
  }
  return [
    row(label, [el('small', { class: k.check === 'bad' ? 'kstate bad' : 'kstate' }, note)], null),
    el(
      'ol',
      { class: 'steps' },
      el('li', {}, link(GROQ_KEYS, t('apikeys.step1')), t('apikeys.step1Rest')),
      el('li', {}, t('apikeys.step2'), el('b', {}, 'Kryakl'), t('apikeys.step2Rest')),
      el('li', {}, t('apikeys.step3')),
      el('li', {}, t('apikeys.step4'), save),
    ),
  ]
}

/** One switch per part that can go to Groq. */
function partRows(s: Settings): HTMLElement[] {
  const set = (part: keyof Settings['remote']) => (on: boolean) => post({ type: 'remote', part, on })
  return [
    toggleCard('mic', t('apikeys.partDictate'), s.remote.dictate, set('dictate'), t('apikeys.partDictateNote')),
    toggleCard('file-audio', t('apikeys.partTranscribe'), s.remote.transcribe, set('transcribe'), t('apikeys.partTranscribeNote')),
    toggleCard('languages', t('apikeys.partLlm'), s.remote.llm, set('llm'), t('apikeys.partLlmNote')),
    toggleCard('scan-text', t('apikeys.partScreen'), s.remote.screen, set('screen'), t('apikeys.partScreenNote')),
  ]
}

let redraw: () => void = () => undefined

/** Models › Groq; `again` draws it anew (the field's Replace and Escape). */
export function groqPage(v: AppView, again: () => void): HTMLElement[] {
  redraw = again
  const s = v.settings
  const all = s.remote.dictate && s.remote.transcribe && s.remote.llm
  // The page is Cloud models (2026-12-16, the owner): Groq and DeepInfra each under a heading of its own.
  const out: HTMLElement[] = [grp(t('apikeys.groqHead')), el('p', { class: 'para' }, t('apikeys.groqWhat')), aside('info', t('apikeys.price'))]
  if (!v.keys.usable) out.push(warn(t('apikeys.noEncryption')))
  out.push(...groqKeyRow(v))
  if (v.keys.groq.set) {
    out.push(
      card('cloud', t('apikeys.useGroq'), [t('apikeys.useGroqNote')], all ? linkBtn(t('apikeys.useNone'), () => post({ type: 'useGroq', on: false })) : btn(t('apikeys.useAll'), () => post({ type: 'useGroq', on: true }), 'primary')),
      ...partRows(s),
      grp(t('apikeys.usage')),
      ...usageRows(v),
    )
  }
  out.push(
    paidAside(),
    aside('cloud', t('apikeys.leaves'), ' ', link(GROQ_PRIVACY, t('apikeys.privacy'))),
    aside('lock', t('apikeys.safe')),
  )
  if (v.keys.groq.set) out.push(...deepinfraSection(v))
  return out
}

/** DeepInfra, Groq's paid backup (2026-12-16): its key, and what went there in the last 24 hours with its price. */
function deepinfraSection(v: AppView): HTMLElement[] {
  const out: HTMLElement[] = [grp(t('apikeys.deepinfra')), el('p', { class: 'para' }, t('apikeys.deepinfraWhat')), ...keyRow(v, 'deepinfra')]
  if (v.keys.deepinfra.set) {
    const used = v.keys.deepinfraUsage.filter(u => u.day.requests)
    const minutes = Math.round(used.reduce((n, u) => n + u.day.seconds, 0) / 60)
    const requests = used.reduce((n, u) => n + u.day.requests, 0)
    const dollars = deepinfraCost(used)
    out.push(
      row(
        t('apikeys.deepinfraToday'),
        [requests ? t('apikeys.deepinfraSpent', { n: requests, minutes, cost: dollars < 0.01 ? '< 0.01' : dollars.toFixed(2) }) : t('apikeys.deepinfraNone')],
        null,
      ),
    )
  }
  out.push(aside('cloud', t('apikeys.deepinfraLeaves'), ' ', link(DEEPINFRA_PRIVACY, t('apikeys.deepinfraPrivacy'))))
  return out
}

/** More than the free day (2026-12-16, the owner): Groq's paid plan, what it costs, where to turn it on. */
function paidAside(): HTMLElement {
  return aside('key-round', t('apikeys.paid'), ' ', link(GROQ_BILLING, t('apikeys.paidLink')))
}

/** Hugging Face's key on Who spoke when, the one place it serves: needed once, to download the voices' model. */
export function hfSection(v: AppView): HTMLElement[] {
  return [grp('Hugging Face'), el('p', { class: 'para' }, t('apikeys.hfWhat')), ...hfKeyRows(v)]
}

/** The Groq key's line alone, the same as on this page, for the first run's setup. */
export function groqKeyRows(v: AppView, again: () => void): HTMLElement[] {
  redraw = again
  return [...groqKeyRow(v), aside('info', t('apikeys.price')), paidAside(), aside('cloud', t('apikeys.leaves'), ' ', link(GROQ_PRIVACY, t('apikeys.privacy'))), aside('lock', t('apikeys.safe'))]
}

/** Groq's line on Models: what goes there now, else that it is off or has no key. */
export function groqValue(v: AppView): string {
  if (!v.keys.groq.set) return t('models.whereGroqNoKey')
  const r = v.settings.remote
  const parts = [
    ...(r.dictate ? [t('models.groqDictate')] : []),
    ...(r.transcribe ? [t('models.groqTranscribe')] : []),
    ...(r.llm ? [t('models.groqLlm')] : []),
    ...(r.screen ? [t('models.groqScreen')] : []),
  ]
  return parts.length ? parts.join(', ') : t('models.groqOff')
}

/** Groq works for something now: its line is marked. */
export const groqOn = (v: AppView): boolean => v.keys.groq.set && v.keys.groq.check !== 'bad' && Object.values(v.settings.remote).some(Boolean)

/** Groq does the language model's work (Talk, Check, text editing): pages then ask for no model here. */
export const groqLlm = (v: AppView): boolean => v.keys.groq.set && v.settings.remote.llm

/** Groq hears dictated phrases: their keys work with no speech engine here (notes and Talk still need it). */
export const groqDictate = (v: AppView): boolean => v.keys.groq.set && v.settings.remote.dictate

/** Groq reads a screenshot's text (Windows when it cannot). */
export const groqScreen = (v: AppView): boolean => v.keys.groq.set && !!v.settings.remote.screen
