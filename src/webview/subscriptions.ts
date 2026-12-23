// Settings › Use your Google and OpenAI subscriptions (2026-12-23, the owner named the section and
// asked for the steps inside it): what a plan the person already pays for can do in Kryakl, how to
// connect it step by step, what it does now, and who is asked first. A Gemini key is typed here and
// goes to main at once; ChatGPT is connected in the browser, so no password is ever typed here.

import { formatDate, numberText, t } from '../i18n'
import type { AppView, Settings } from '../protocol'
import type { SpendView } from '../remote/spend'
import { amountText, creditText, moneyText, todayText } from '../remote/spendtext'
import { backAt, dayPercent } from '../remote/usagetext'
import { el } from './dom'
import { groqOn, keyRow, onRedraw, speechSubs, textSubs } from './keys'
import { aside, btn, grp, link, linkBtn, navCard, post, radioRow, row, select, toggleCard, warn } from './ui'

const BILLING = 'https://aistudio.google.com/billing'
const SPEND = 'https://aistudio.google.com/spend'
const KEYS = 'https://aistudio.google.com/api-keys'
const PLANS = 'https://aistudio.google.com/docs/google-ai-plans'
const DATA = 'https://aistudio.google.com/docs/billing'
const USAGE = 'https://chatgpt.com/settings/usage'
const CHATGPT_HELP = 'https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites'

const change = (patch: Partial<Settings['subscriptions']>) => post({ type: 'subscriptions', patch })

/** The section's lines: each service with what it does now; Models has them as one (`apart` false). */
export function subscriptionRows(v: AppView, open: () => void, apart = false): HTMLElement[] {
  const { gemini, chatgpt } = v.subscriptions
  const s = v.settings.subscriptions
  const google = !gemini.set ? t('subs.off') : [s.geminiDictate ? t('subs.doesSpeech') : '', s.geminiLlm ? t('subs.doesTexts') : ''].filter(Boolean).join(', ') || t('subs.idle')
  const openai = chatgpt.lapsed ? t('subs.lapsed') : !chatgpt.connected ? t('subs.off') : s.chatgptLlm ? t('subs.doesTexts') : t('subs.idle')
  if (!apart) {
    const on = [...new Set([...textSubs(v), ...speechSubs(v)])]
    return [navCard('key-round', t('subs.title'), t('subs.lineNote'), on.length ? on.join(', ') : t('subs.off'), open, 'subscriptions', on.length > 0)]
  }
  return [
    navCard('mic', 'Google Gemini', t('subs.geminiLine'), google, open, 'subscriptions', gemini.set && (s.geminiDictate || s.geminiLlm)),
    navCard('languages', 'ChatGPT', t('subs.chatgptLine'), openai, open, '', chatgpt.connected && s.chatgptLlm),
  ]
}

/** "usually 1.4 s here", once measured. */
const usual = (v: AppView, id: string): string[] => {
  const seconds = v.subscriptions.usual[id]
  return seconds === undefined ? [] : [t('subs.usual', { s: numberText(seconds, 1) })]
}

/** Today and this month, on top of a connected service: its dollars (Gemini's) or requests on the right, what they were for under it. */
function spentRows(spent: SpendView, money: boolean): HTMLElement[] {
  const line = (label: string, tally: SpendView['today'], ...more: string[]) =>
    row(label, [amountText(tally) || t('spend.nothing'), ...more], el('span', { class: 'v' }, money ? moneyText(tally.usd) : t('spend.requests', { n: tally.texts.requests })))
  return [line(t('spend.today'), spent.today), line(t('spend.month'), spent.month, ...(money && spent.month.usd ? [creditText(spent.month.usd)] : []))]
}

/** Home's lines: what each cloud service at work has spent, Groq's free limit among them; a tap opens its page. */
export function cloudSpendRows(v: AppView, openGroq: () => void, openSubs: () => void): HTMLElement[] {
  const { gemini, chatgpt } = v.subscriptions
  const out: HTMLElement[] = []
  if (groqOn(v)) {
    const usage = v.keys.usage
    const back = usage.find(u => u.model === 'whisper-large-v3' && u.out && u.until)?.until
    out.push(navCard(null, 'Groq', t('spend.groqNote'), back ? t('spend.back', { time: backAt(back) }) : t('spend.groqValue', { n: dayPercent(usage) }), openGroq))
  }
  if (textSubs(v).includes('Gemini') || speechSubs(v).length) out.push(navCard(null, 'Gemini', todayText(gemini.spent.today), gemini.empty ? t('spend.empty') : t('spend.inMonth', { usd: moneyText(gemini.spent.month.usd) }), openSubs))
  if (textSubs(v).includes('ChatGPT')) out.push(navCard(null, 'ChatGPT', todayText(chatgpt.spent.today), chatgpt.lapsed ? t('subs.lapsed') : chatgpt.out ? t('spend.back', { time: backAt(chatgpt.out) }) : t('spend.monthRequests', { n: chatgpt.spent.month.texts.requests }), openSubs))
  return out.length ? [grp(t('spend.head')), ...out] : []
}

function geminiPart(v: AppView): HTMLElement[] {
  const g = v.subscriptions.gemini
  const s = v.settings.subscriptions
  const out: HTMLElement[] = [grp('Google Gemini'), el('p', { class: 'para' }, t('subs.geminiWhat'), ' ', link(PLANS, t('subs.geminiPlans')))]
  if (g.set) out.push(...spentRows(g.spent, true), row(t('subs.spentHow'), [t('subs.spentNote')], link(SPEND, t('subs.spentOpen'))))
  if (g.set && g.empty) out.push(warn(t('subs.geminiEmpty'), ' ', link(BILLING, t('subs.openBilling'))))
  if (g.set && g.free) out.push(warn(t('subs.geminiFree'), ' ', link(BILLING, t('subs.openBilling'))))
  out.push(
    ...keyRow('gemini', g, t('subs.geminiKey'), 'Google', 'AQ.…', save => [
      el('li', {}, link(BILLING, t('subs.g1')), t('subs.g1Rest')),
      el('li', {}, t('subs.g2')),
      el('li', {}, t('subs.g3')),
      el('li', {}, link(SPEND, t('subs.g4')), t('subs.g4Rest')),
      el('li', {}, link(KEYS, t('subs.g5')), t('subs.g5Rest')),
      el('li', {}, t('subs.g6'), save),
    ]),
  )
  if (g.set)
    out.push(
      toggleCard('mic', t('subs.geminiDictate'), s.geminiDictate, geminiDictate => change({ geminiDictate }), t('subs.geminiDictateNote'), ...usual(v, 'speech:Gemini')),
      toggleCard('languages', t('subs.geminiTexts'), s.geminiLlm, geminiLlm => change({ geminiLlm }), t('subs.textsNote'), ...usual(v, 'texts:Gemini')),
    )
  out.push(aside('cloud', t('subs.geminiLeaves'), ' ', link(DATA, t('subs.geminiTerms'))))
  return out
}

function chatgptPart(v: AppView): HTMLElement[] {
  const c = v.subscriptions.chatgpt
  const s = v.settings.subscriptions
  const out: HTMLElement[] = [grp('ChatGPT'), el('p', { class: 'para' }, t('subs.chatgptWhat'))]
  if (c.fault) out.push(warn(t(`subs.fault.${c.fault}`)))
  if (!c.connected) {
    if (c.lapsed) out.push(warn(t('subs.lapsedNote')))
    out.push(
      el(
        'ol',
        { class: 'steps' },
        el('li', {}, t('subs.c1')),
        el('li', {}, t('subs.c2'), el('span', { class: 'kline' }, c.busy ? el('span', { class: 'kchg' }, el('small', {}, t('subs.waiting')), linkBtn(t('common.cancel'), () => post({ type: 'chatgpt', do: 'cancel' }))) : btn(t('subs.connect'), () => post({ type: 'chatgpt', do: 'connect' }), 'primary'))),
        el('li', {}, t('subs.c3')),
        el('li', {}, t('subs.c4')),
      ),
    )
  } else {
    out.push(...spentRows(c.spent, false), row(t('subs.leftHow'), [t('subs.leftNote')], link(USAGE, t('subs.leftOpen'))))
    // OpenAI asks that the first time the person be told their plan is what is spent.
    if (!s.seen) out.push(row(t('subs.notice'), [t('subs.noticeNote')], btn(t('subs.gotIt'), () => change({ seen: true }), 'primary')))
    if (c.out) out.push(row(t('subs.out', { time: formatDate(new Date(c.out), { hour: '2-digit', minute: '2-digit' }) }), [t('subs.outNote')], btn(t('subs.manage'), () => post({ type: 'openLink', url: USAGE }), 'primary')))
    out.push(
      row(t('subs.connected'), [...(c.email ? [c.email] : []), ...usual(v, 'texts:ChatGPT')], el('span', { class: 'kchg' }, linkBtn(t('subs.manage'), () => post({ type: 'openLink', url: USAGE })), linkBtn(t('subs.disconnect'), () => post({ type: 'chatgpt', do: 'disconnect' })))),
      toggleCard('languages', t('subs.chatgptTexts'), s.chatgptLlm, chatgptLlm => change({ chatgptLlm }), t('subs.textsNote')),
    )
    if (c.models.length)
      out.push(
        row(
          t('subs.model'),
          [t('subs.modelNote')],
          select(s.chatgptModel, [['', t('subs.modelAuto', { model: c.models.some(m => m.id === s.chatgptModel) ? '' : c.using }).replace(/ · $/, '')], ...c.models.map((m): [string, string] => [m.id, m.name])], chatgptModel => change({ chatgptModel })),
        ),
      )
  }
  out.push(aside('info', t('subs.chatgptLimit'), ' ', link(CHATGPT_HELP, t('subs.chatgptHelp'))), aside('cloud', t('subs.chatgptLeaves')))
  return out
}

/** Who is asked first: ChatGPT or Gemini for texts, the subscriptions or Groq for everything; only where there is a choice. */
function orderPart(v: AppView): HTMLElement[] {
  const s = v.settings.subscriptions
  const { groq } = v.keys
  const out: HTMLElement[] = []
  if (textSubs(v).length > 1)
    out.push(
      grp(t('subs.textsOrder')),
      radioRow('ChatGPT', [t('subs.thenOther', { name: 'Gemini' })], s.texts === 'chatgpt', () => change({ texts: 'chatgpt' })),
      radioRow('Gemini', [t('subs.thenOther', { name: 'ChatGPT' })], s.texts === 'gemini', () => change({ texts: 'gemini' })),
    )
  const both = groq.set && ((v.settings.remote.llm && textSubs(v).length > 0) || (v.settings.remote.dictate && speechSubs(v).length > 0))
  if (both)
    out.push(
      grp(t('subs.order')),
      radioRow(t('subs.after'), [t('subs.afterNote')], !s.first, () => change({ first: false })),
      radioRow(t('subs.before'), [t('subs.beforeNote')], s.first, () => change({ first: true })),
    )
  return out
}

/** The page; `again` draws it anew (the key field's Replace and Escape). */
export function subscriptionsPage(v: AppView, again: () => void): HTMLElement[] {
  onRedraw(again)
  return [
    el('p', { class: 'para' }, t('subs.intro')),
    ...(v.keys.usable ? [] : [warn(t('apikeys.noEncryption'))]),
    ...geminiPart(v),
    ...chatgptPart(v),
    ...orderPart(v),
    aside('lock', t('subs.safe')),
  ]
}
