// Models › Groq (2026-11-23, the owner: Settings › Service keys "относится к моделям"): Groq's key,
// what goes there, the day's use and what leaves the computer; and Hugging Face's key, shown on Who
// spoke when, the one place it serves. Each key is entered in one place. A key typed here goes to
// main at once and the field is emptied; the page only ever learns its last four letters back.

import { numberText, t } from '../i18n'
import type { AppView, Settings } from '../protocol'
import { credentialOf } from '../remote/cfkey'
import { cloudLine } from '../remote/cloudday'
import { usageLines } from '../remote/usagetext'
import { el } from './dom'
import { hfKeyRows } from './speech'
import { aside, btn, card, grp, link, linkBtn, post, radioRow, row, toggleCard, warn } from './ui'

const GROQ_KEYS = 'https://console.groq.com/keys'
const GROQ_PRIVACY = 'https://groq.com/privacy-policy'
const CF_DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai'
const CF_SIGN_UP = 'https://dash.cloudflare.com/sign-up/workers-and-pages'
const CF_PRIVACY = 'https://developers.cloudflare.com/workers-ai/platform/privacy/'

/** "Replace" was tapped: the field comes back over a saved key. */
let replacing = false
let replacingCf = false

/** A key for the models outside is saved, Groq's or Cloudflare's (which takes over when Groq's limit is out, or does it all alone). */
export const remoteKey = (v: AppView): boolean => v.keys.groq.set || v.keys.cloudflare.set

/** A key's check as a few words. */
function stateOf(check: string | undefined): string {
  return check === 'checking' ? t('apikeys.checking') : check === 'bad' ? t('apikeys.bad') : check === 'offline' ? t('apikeys.offline') : check === 'ok' ? t('apikeys.works') : ''
}

/** Cloudflare's key: saved (the token's last four letters), or the account's id and the token to paste, with the steps to get them. */
function cloudflareKeyRows(v: AppView): HTMLElement[] {
  const k = v.keys.cloudflare
  if (k.set && !replacingCf) {
    const state = stateOf(k.check)
    return [
      row(
        t('apikeys.cfKey'),
        [el('small', { class: k.check === 'bad' ? 'kstate bad' : k.check === 'ok' ? 'kstate ok' : 'kstate' }, t('apikeys.saved', { tail: k.tail ?? '' }), state ? ` · ${state}` : '')],
        el(
          'span',
          { class: 'kchg' },
          linkBtn(t('apikeys.checkAgain'), () => post({ type: 'checkKey', service: 'cloudflare' })),
          linkBtn(t('apikeys.replace'), () => {
            replacingCf = true
            redraw()
          }),
          linkBtn(t('apikeys.delete'), () => post({ type: 'removeKey', service: 'cloudflare' })),
        ),
      ),
    ]
  }
  const input = (placeholder: string, label: string, type: string) =>
    el('input', { type, class: 'field wide', placeholder, autocomplete: 'off', spellcheck: 'false', 'aria-label': label })
  const account = input('0123456789abcdef…', t('apikeys.cfAccount'), 'text')
  const token = input('…', t('apikeys.cfToken'), 'password')
  const send = () => {
    const key = credentialOf(account.value, token.value)
    if (!key) {
      ;(account.value.trim() ? token : account).focus()
      return post({ type: 'saveKey', service: 'cloudflare', key: `${account.value.trim()}:${token.value.trim()}` })
    }
    // Out of the page at once: main checks it with Cloudflare and keeps it encrypted.
    account.value = ''
    token.value = ''
    replacingCf = false
    post({ type: 'saveKey', service: 'cloudflare', key })
  }
  for (const field of [account, token]) {
    field.addEventListener('keydown', event => {
      if (event.key === 'Enter') send()
      if (event.key === 'Escape' && replacingCf) {
        event.preventDefault()
        replacingCf = false
        redraw()
      }
    })
  }
  const note = k.check === 'checking' ? t('apikeys.checking') : k.check === 'bad' ? t('apikeys.cfBad') : t('apikeys.notSaved')
  return [
    row(t('apikeys.cfKey'), [el('small', { class: k.check === 'bad' ? 'kstate bad' : 'kstate' }, note)], null),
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

/** Both clouds' day on top (2026-12-16, the owner: the limits of both in one place): the one asked first first, what is spent or when it is back. */
function todayRows(v: AppView): HTMLElement[] {
  const days = v.keys.cloudDays
  if (!days.length) return []
  return [
    grp(t('cloud.today')),
    ...days.map(d => {
      const { name, line } = cloudLine(d, v.keys.now)
      return row(d.first && days.length > 1 ? `${name} · ${t('cloud.first')}` : name, [line], null)
    }),
  ]
}

/** Cloudflare (2026-12-16): what it does, its key, its free day, what it keeps. */
function cloudflareSection(v: AppView): HTMLElement[] {
  return [
    grp('Cloudflare'),
    el('p', { class: 'para' }, t('apikeys.cfWhat')),
    ...cloudflareKeyRows(v),
    aside('shield-check', t('apikeys.cfLeaves'), ' ', link(CF_PRIVACY, t('apikeys.cfPrivacy'))),
  ]
}

/** Groq: its free plan, its key, the day's use, what it keeps. */
function groqSection(v: AppView): HTMLElement[] {
  return [
    grp('Groq'),
    el('p', { class: 'para' }, t('apikeys.price')),
    ...groqKeyRow(v),
    ...(v.keys.groq.set ? [grp(t('apikeys.usage')), ...usageRows(v)] : []),
    aside('shield-check', t('apikeys.leavesGroq'), ' ', link(GROQ_PRIVACY, t('apikeys.privacy'))),
  ]
}

/** With both keys: which is asked first (2026-12-16, the owner: Cloudflare first, as Groq's free day runs out fast). */
function firstRows(s: Settings): HTMLElement[] {
  const cf = s.cloudFirst !== false
  return [
    grp(t('apikeys.first')),
    radioRow(t('apikeys.firstCf'), [t('apikeys.firstCfNote')], cf, () => post({ type: 'cloudFirst', on: true })),
    radioRow(t('apikeys.firstGroq'), [t('apikeys.firstGroqNote')], !cf, () => post({ type: 'cloudFirst', on: false })),
  ]
}

/** The free day spent, per model used today: requests, and the sound or the words. */
function usageRows(v: AppView): HTMLElement[] {
  const lines = usageLines(v.keys.usage)
  if (!lines.length) return [row(t('apikeys.usageNone'), [t('apikeys.usageNoneNote')], null)]
  return lines.map(u => row(u.job, [u.line, ...(u.left ? [u.left] : [])], null))
}

/** The key's line: saved (its last four letters and how its check went), or the field to paste one into. */
function groqKeyRow(v: AppView): HTMLElement[] {
  const k = v.keys.groq
  const state = stateOf(k.check)
  if (k.set && !replacing) {
    return [
      row(
        t('apikeys.groqKey'),
        [el('small', { class: k.check === 'bad' ? 'kstate bad' : k.check === 'ok' ? 'kstate ok' : 'kstate' }, t('apikeys.saved', { tail: k.tail ?? '' }), state ? ` · ${state}` : '')],
        el(
          'span',
          { class: 'kchg' },
          linkBtn(t('apikeys.checkAgain'), () => post({ type: 'checkKey', service: 'groq' })),
          linkBtn(t('apikeys.replace'), () => {
            replacing = true
            redraw()
          }),
          linkBtn(t('apikeys.delete'), () => post({ type: 'removeKey', service: 'groq' })),
        ),
      ),
    ]
  }
  const field = el('input', {
    type: 'password',
    class: 'field wide',
    placeholder: 'gsk_…',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': t('apikeys.groqKey'),
  })
  const send = () => {
    const key = field.value.trim()
    if (!key) return field.focus()
    // Out of the page at once: main checks it with Groq and keeps it encrypted.
    field.value = ''
    replacing = false
    post({ type: 'saveKey', service: 'groq', key })
  }
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') send()
    if (event.key === 'Escape' && replacing) {
      event.preventDefault()
      replacing = false
      redraw()
    }
  })
  const note = k.check === 'checking' ? t('apikeys.checking') : k.check === 'bad' ? t('apikeys.bad') : t('apikeys.notSaved')
  return [
    row(t('apikeys.groqKey'), [el('small', { class: k.check === 'bad' ? 'kstate bad' : 'kstate' }, note)], null),
    el(
      'ol',
      { class: 'steps' },
      el('li', {}, link(GROQ_KEYS, t('apikeys.step1')), t('apikeys.step1Rest')),
      el('li', {}, t('apikeys.step2'), el('b', {}, 'Kryakl'), t('apikeys.step2Rest')),
      el('li', {}, t('apikeys.step3'), el('span', { class: 'kline' }, el('span', { class: 'kchg' }, field, btn(t('apikeys.save'), send, 'primary')))),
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

/**
 * Models › Cloud (2026-12-16, the owner: Cloudflare is not to hide inside Groq, "объединить под одно, облачное"):
 * what goes to the cloud, which service is asked first, then each service with its key and its day.
 */
export function groqPage(v: AppView, again: () => void): HTMLElement[] {
  redraw = again
  const s = v.settings
  const all = s.remote.dictate && s.remote.transcribe && s.remote.llm
  // The page is titled Cloud already: no heading of its own.
  const out: HTMLElement[] = [el('p', { class: 'para' }, t('apikeys.groqWhat'))]
  if (!v.keys.usable) out.push(warn(t('apikeys.noEncryption')))
  out.push(...todayRows(v))
  if (remoteKey(v)) {
    out.push(
      card('cloud', t('apikeys.useGroq'), [t('apikeys.useGroqNote')], all ? linkBtn(t('apikeys.useNone'), () => post({ type: 'useGroq', on: false })) : btn(t('apikeys.useAll'), () => post({ type: 'useGroq', on: true }), 'primary')),
      ...partRows(s),
    )
  }
  out.push(aside('cloud', t('apikeys.cloudLeaves')))
  if (v.keys.groq.set && v.keys.cloudflare.set) out.push(...firstRows(s))
  // The one asked first stands first on the page too.
  const sections = s.cloudFirst !== false ? [...cloudflareSection(v), ...groqSection(v)] : [...groqSection(v), ...cloudflareSection(v)]
  out.push(...sections, aside('lock', t('apikeys.safe')))
  return out
}

/** Hugging Face's key on Who spoke when, the one place it serves: needed once, to download the voices' model. */
export function hfSection(v: AppView): HTMLElement[] {
  return [grp('Hugging Face'), el('p', { class: 'para' }, t('apikeys.hfWhat')), ...hfKeyRows(v)]
}

/** The keys' lines, the same as on Models › Cloud, for the first run's setup: Cloudflare's, then Groq's; either is enough. */
export function groqKeyRows(v: AppView, again: () => void): HTMLElement[] {
  redraw = again
  return [
    grp('Cloudflare'),
    el('p', { class: 'para' }, t('apikeys.cfWhat')),
    ...cloudflareKeyRows(v),
    grp('Groq'),
    el('p', { class: 'para' }, t('apikeys.price')),
    ...groqKeyRow(v),
    aside('cloud', t('apikeys.cloudLeaves')),
    aside('lock', t('apikeys.safe')),
  ]
}

/** Groq's line on Models: what goes there now, else that it is off or has no key. */
export function groqValue(v: AppView): string {
  if (!remoteKey(v)) return t('models.whereGroqNoKey')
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
export const groqOn = (v: AppView): boolean =>
  ((v.keys.groq.set && v.keys.groq.check !== 'bad') || (v.keys.cloudflare.set && v.keys.cloudflare.check !== 'bad')) && Object.values(v.settings.remote).some(Boolean)

/** Groq does the language model's work (Talk, Check, text editing): pages then ask for no model here. */
export const groqLlm = (v: AppView): boolean => remoteKey(v) && v.settings.remote.llm

/** Groq hears dictated phrases: their keys work with no speech engine here (notes and Talk still need it). */
export const groqDictate = (v: AppView): boolean => remoteKey(v) && v.settings.remote.dictate

/** Groq reads a screenshot's text (Windows when it cannot). */
export const groqScreen = (v: AppView): boolean => remoteKey(v) && !!v.settings.remote.screen
