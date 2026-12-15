// A download that failed says where it came from and why, and Models ›
// Install by hand takes the files downloaded another way (manual.ts in
// main): each file with its link, Choose files…, and the folder Kryakl keeps
// them in (2026-12-15: a person in Russia could not reach GitHub's file
// servers and was told only "the download failed").

import { looksBlocked, type DownloadFailure } from '../downloadfailure'
import { languageName, t } from '../i18n'
import type { AppView, ManualPackView } from '../protocol'
import { el } from './dom'
import { bad, btn, grp, linkBtn, post, row } from './ui'
import { toast } from './speech'

const mb = (bytes: number) => `${Math.max(0.1, Math.round(bytes / 1e5) / 10)} MB`

/** Why a download failed, when it is known: the site and the reason, what may help, that Try again goes on from where it stopped. */
export function failedNotes(error: DownloadFailure | undefined, plain: string): HTMLElement[] {
  if (!error) return [bad(plain)]
  const why =
    error.why === 'stalled'
      ? t('download.whyStalled')
      : error.why === 'unreachable'
        ? t('download.whyUnreachable')
        : error.why === 'http'
          ? t('download.whyHttp', { status: String(error.status ?? '') })
          : t('download.whyBroken')
  return [
    bad(t('download.failedFrom', { host: error.host, why })),
    ...(looksBlocked(error) ? [el('small', {}, t('download.blocked'))] : []),
    ...(error.why !== 'broken' ? [el('small', {}, t('download.goesOn'))] : []),
  ]
}

function packRows(pack: ManualPackView): HTMLElement[] {
  const title = pack.key === 'voice' ? t('manual.voice') : t('manual.fast', { languages: pack.languages.map(code => languageName(code)).join(', ') })
  const left = pack.files.filter(f => !f.here).length
  const head = grp(title, left ? t('manual.left', { n: String(left), total: String(pack.files.length) }) : t('manual.allHere'))
  if (!left) return [head, row(t('manual.folder'), [el('small', { class: 'mono' }, pack.folder)], linkBtn(t('manual.openFolder'), () => post({ type: 'manualFolder', pack: pack.key })))]
  const files = pack.files.map((f, index) =>
    row(
      el('span', { class: 'mono' }, f.name),
      [`${mb(f.bytes)}${f.lang ? ` · ${languageName(f.lang)}` : ''} · ${f.here ? t('manual.here') : t('manual.missing')}`],
      f.here ? null : linkBtn(t('settings.download'), () => post({ type: 'manualLink', pack: pack.key, index })),
    ),
  )
  return [
    head,
    row(pack.key === 'voice' ? t('manual.step1') : t('manual.step1Fast'), [], linkBtn(t('manual.copyLinks'), () => (post({ type: 'manualCopy', pack: pack.key }), toast(t('manual.copied'))))),
    ...files,
    row(pack.key === 'voice' ? t('manual.step3') : t('manual.folder'), [el('small', { class: 'mono' }, pack.folder)], linkBtn(t('manual.openFolder'), () => post({ type: 'manualFolder', pack: pack.key }))),
  ]
}

/** Models › Install by hand. */
export function manualPage(v: AppView): HTMLElement[] {
  const m = v.manual
  const missing = m.packs.some(p => p.files.some(f => !f.here))
  const last = m.last
  const result: HTMLElement[] = []
  if (m.busy) result.push(el('small', {}, t('manual.checking')))
  else if (last) {
    result.push(el('small', {}, t('manual.result', { n: last.placed })))
    if (last.unknown.length) result.push(bad(t('manual.unknown', { names: last.unknown.join(', ') })))
    if (last.broken.length) result.push(bad(t('manual.broken', { names: last.broken.join(', ') })))
  }
  const choose = btn(t('manual.choose'), () => post({ type: 'manualChoose' }), 'primary')
  choose.disabled = m.busy
  return [
    row(t('page.manual'), [t('manual.intro')]),
    ...(missing ? [] : [row(t('manual.empty'), [])]),
    ...m.packs.flatMap(packRows),
    grp(t('manual.give')),
    row(t('manual.step2'), result, choose, linkBtn(t('manual.checkAgain'), () => post({ type: 'manualCheck' }))),
  ]
}
