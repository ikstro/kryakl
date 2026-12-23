// Models › Groq (2026-11-23, the owner: Settings › Service keys "относится к моделям"): Groq's key,
// what goes there, the day's use and what leaves the computer; and Hugging Face's key, shown on Who
// spoke when, the one place it serves. Each key is entered in one place. A key typed here goes to
// main at once and the field is emptied; the page only ever learns its last four letters back.

import { formatDate, t } from '../i18n'
import type { AppView, Settings } from '../protocol'
import type { KeyView } from '../remote/keys'
import { credentialOf } from '../remote/cfkey'
import { usageLines } from '../remote/usagetext'
import { el } from './dom'
import { hfKeyRows } from './speech'
import { aside, btn, card, grp, link, linkBtn, post, row, toggleCard, warn } from './ui'

const GROQ_KEYS = 'https://console.groq.com/keys'
const GROQ_BILLING = 'https://console.groq.com/settings/billing'
const GROQ_PRIVACY = 'https://groq.com/privacy-policy'
const CF_DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai'
const CF_SIGN_UP = 'https://dash.cloudflare.com/sign-up/workers-and-pages'
const CF_PRIVACY = 'https://developers.cloudflare.com/workers-ai/platform/privacy/'

/** "Replace" was tapped: the field comes back over a saved key, per service. */
const replacing: Record<'groq' | 'cloudflare' | 'gemini', boolean> = { groq: false, cloudflare: false, gemini: false }

/** The free day spent, per model used today: requests, and the sound or the words. */
function usageRows(v: AppView): HTMLElement[] {
  const lines = usageLines(v.keys.usage)
  if (!lines.length) return [row(t('apikeys.usageNone'), [t('apikeys.usageNoneNote')], null)]
  return lines.map(u => row(u.job, [u.line, ...(u.left ? [u.left] : [])], null))
}

function groqKeyRow(v: AppView): HTMLElement[] {
  return keyRow('groq', v.keys.groq, t('apikeys.groqKey'), 'Groq', 'gsk_…', save => [
    el('li', {}, link(GROQ_KEYS, t('apikeys.step1')), t('apikeys.step1Rest')),
    el('li', {}, t('apikeys.step2'), el('b', {}, 'Kryakl'), t('apikeys.step2Rest')),
    el('li', {}, t('apikeys.step3')),
    el('li', {}, t('apikeys.step4'), save),
  ])
}

/** A key's line: saved (its last four letters and how its check went), or the `steps` to get one with the field to paste it into (`save`). */
export function keyRow(service: 'groq' | 'gemini', k: KeyView, label: string, name: string, shape: string, steps: (save: HTMLElement) => HTMLElement[]): HTMLElement[] {
  const said = { checking: t('apikeys.checking', { service: name }), bad: t('apikeys.bad', { service: name }), offline: t('apikeys.offline', { service: name }), ok: t('apikeys.works') }
  const state = k.check ? said[k.check] : ''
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
    placeholder: shape,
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
  const note = k.check === 'checking' || k.check === 'bad' ? state : t('apikeys.notSaved')
  const save = el('span', { class: 'kline' }, el('span', { class: 'kchg' }, field, btn(t('apikeys.save'), send, 'primary')))
  return [
    row(label, [el('small', { class: k.check === 'bad' ? 'kstate bad' : 'kstate' }, note)], null),
    el('ol', { class: 'steps' }, ...steps(save)),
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

/** A page that shows a key's field: how it is drawn anew. */
export function onRedraw(again: () => void): void {
  redraw = again
}

/** Models › Groq; `again` draws it anew (the field's Replace and Escape). */
export function groqPage(v: AppView, again: () => void): HTMLElement[] {
  redraw = again
  const s = v.settings
  const all = s.remote.dictate && s.remote.transcribe && s.remote.llm
  // The page is Cloud keys (2026-12-17, the owner: "у нас должны быть облачные ключи"): Groq and Cloudflare each under a heading of its own.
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
  if (v.keys.groq.set) out.push(...cloudflareSection(v))
  return out
}

/** Cloudflare's key: saved (the token's last four letters), or the account's id and the token to paste, with the steps to get them. */
function cloudflareKeyRows(v: AppView): HTMLElement[] {
  const k = v.keys.cloudflare
  const state = k.check === 'checking' ? t('apikeys.checking', { service: 'Cloudflare' }) : k.check === 'bad' ? t('apikeys.cfBad') : k.check === 'offline' ? t('apikeys.offline', { service: 'Cloudflare' }) : k.check === 'ok' ? t('apikeys.works') : ''
  if (k.set && !replacing.cloudflare) {
    return [
      row(
        t('apikeys.cfKey'),
        [el('small', { class: k.check === 'bad' ? 'kstate bad' : k.check === 'ok' ? 'kstate ok' : 'kstate' }, t('apikeys.saved', { tail: k.tail ?? '' }), state ? ` · ${state}` : '')],
        el(
          'span',
          { class: 'kchg' },
          linkBtn(t('apikeys.checkAgain'), () => post({ type: 'checkKey', service: 'cloudflare' })),
          linkBtn(t('apikeys.replace'), () => {
            replacing.cloudflare = true
            redraw()
          }),
          linkBtn(t('apikeys.delete'), () => post({ type: 'removeKey', service: 'cloudflare' })),
        ),
      ),
    ]
  }
  const input = (placeholder: string, label: string, type: string) => el('input', { type, class: 'field wide', placeholder, autocomplete: 'off', spellcheck: 'false', 'aria-label': label })
  const account = input('0123456789abcdef…', t('apikeys.cfAccount'), 'text')
  const token = input('…', t('apikeys.cfToken'), 'password')
  const send = () => {
    const key = credentialOf(account.value, token.value)
    // One of the two does not look right: main says so on the line, the fields stay as typed.
    if (!key) {
      ;(account.value.trim() ? token : account).focus()
      return post({ type: 'saveKey', service: 'cloudflare', key: `${account.value.trim()}:${token.value.trim()}` })
    }
    // Out of the page at once: main checks the pair with Cloudflare and keeps it encrypted.
    account.value = ''
    token.value = ''
    replacing.cloudflare = false
    post({ type: 'saveKey', service: 'cloudflare', key })
  }
  for (const field of [account, token]) {
    field.addEventListener('keydown', event => {
      if (event.key === 'Enter') send()
      if (event.key === 'Escape' && replacing.cloudflare) {
        event.preventDefault()
        replacing.cloudflare = false
        redraw()
      }
    })
  }
  return [
    row(t('apikeys.cfKey'), [el('small', { class: k.check === 'bad' ? 'kstate bad' : 'kstate' }, state || t('apikeys.notSaved'))], null),
    el(
      'ol',
      { class: 'steps' },
      el('li', {}, link(CF_SIGN_UP, t('apikeys.cfStep1')), t('apikeys.cfStep1Rest')),
      el('li', {}, link(CF_DASHBOARD, t('apikeys.cfStep2')), t('apikeys.cfStep2Rest')),
      el('li', {}, t('apikeys.cfStep3'), el('span', { class: 'kline' }, account)),
      el('li', {}, t('apikeys.cfStep4'), el('span', { class: 'kline' }, el('span', { class: 'kchg' }, token, btn(t('apikeys.save'), send, 'primary')))),
    ),
  ]
}

/** Cloudflare, Groq's free backup (2026-12-17, in place of the paid DeepInfra): what it does, its two-part key, its free day, what it keeps. */
function cloudflareSection(v: AppView): HTMLElement[] {
  const out: HTMLElement[] = [grp(t('apikeys.cfHead')), el('p', { class: 'para' }, t('apikeys.cfWhat')), ...cloudflareKeyRows(v)]
  if (v.keys.cloudflare.set) {
    const day = v.keys.cloudflareDay
    const time = (at: number) => formatDate(new Date(at), { hour: '2-digit', minute: '2-digit' })
    const line = day.back ? t('apikeys.cfOut', { time: time(day.back) }) : day.requests ? t('apikeys.cfSpent', { n: day.percent, requests: day.requests, time: time(day.resets) }) : t('apikeys.cfNone')
    out.push(row(t('apikeys.cfToday'), [line], null))
  }
  out.push(aside('cloud', t('apikeys.cfLeaves'), ' ', link(CF_PRIVACY, t('apikeys.cfPrivacy'))))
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

/** The subscriptions that answer texts, in the person's order (Settings › Use your Google and OpenAI subscriptions). */
export function textSubs(v: AppView): string[] {
  const s = v.settings.subscriptions
  const c = v.subscriptions.chatgpt
  const on = [...(s.chatgptLlm && (c.connected || c.lapsed) ? ['ChatGPT'] : []), ...(s.geminiLlm && v.subscriptions.gemini.set ? ['Gemini'] : [])]
  return s.texts === 'gemini' ? on.reverse() : on
}

/** The one that hears dictated phrases: Gemini alone, as a ChatGPT plan has no speech. */
export const speechSubs = (v: AppView): string[] => (v.settings.subscriptions.geminiDictate && v.subscriptions.gemini.set ? ['Gemini'] : [])

/** Who does an action online, the first asked first; empty while this computer does it. */
export function cloudsOf(v: AppView, part: 'llm' | 'dictate'): string[] {
  const groq = v.keys.groq.set && v.settings.remote[part] ? ['Groq'] : []
  const subs = part === 'llm' ? textSubs(v) : speechSubs(v)
  return v.settings.subscriptions.first ? [...subs, ...groq] : [...groq, ...subs]
}

/** Something goes online now. */
export const cloudOn = (v: AppView): boolean => groqOn(v) || cloudLlm(v) || cloudDictate(v)

/** Groq works for something now: its line is marked. */
export const groqOn = (v: AppView): boolean => v.keys.groq.set && v.keys.groq.check !== 'bad' && Object.values(v.settings.remote).some(Boolean)

/** The language model's work (Talk, Check, text editing) goes online: pages then ask for no model here. */
export const cloudLlm = (v: AppView): boolean => cloudsOf(v, 'llm').length > 0

/** Dictated phrases are heard online: their keys work with no speech engine here (notes and Talk still need it). */
export const cloudDictate = (v: AppView): boolean => cloudsOf(v, 'dictate').length > 0

/** Groq reads a screenshot's text (Windows when it cannot). */
export const groqScreen = (v: AppView): boolean => v.keys.groq.set && !!v.settings.remote.screen
