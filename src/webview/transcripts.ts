// Transcribe and Transcripts: a new transcription (a file dropped anywhere in
// the window or picked, or the microphone), the library of every transcript
// (searched by its words), and one transcript: its progress while the engine
// works, then who said what, editable, with the sound under it, export, copy,
// the knowledge base. The library and an unfinished transcript follow the
// engine's work by asking it again every moment and a half; the bar moves in
// place, so its light keeps running.

import { formatDate, languageName, t, uiLanguage } from '../i18n'
import type { AppView } from '../protocol'
import { MODELS } from '../speechplan'
import { byMonth, copiedText, stats, type Piece } from '../transcriptlib'
import { el, icon } from './dom'
import { caps } from './keycaps'
import { ChunkRecorder, micTrouble } from './recorder'
import {
  api,
  clock,
  fault,
  fileName,
  installed,
  length,
  minutesPerHour,
  minutesText,
  phrase,
  pickKb,
  problem,
  redrawPage,
  running,
  showFile,
  SpeechError,
  speakersMissing,
  toast,
  type Row,
  type Source,
  type Transcript,
  type Utterance,
} from './speech'
import { aside, btn, card, linkBtn, post, row, seg } from './ui'

type Hooks = {
  view: () => AppView | undefined
  /** The Transcripts page is the one open. */
  shown: () => boolean
  /** Opens the Transcripts page (on a transcript, when it is set). */
  show: () => void
  /** Opens the Transcribe page (the engine and the speakers are set up there). */
  setup: () => void
}

let hooks: Hooks = { view: () => undefined, shown: () => false, show: () => {}, setup: () => {} }
export const setTranscriptHooks = (h: Hooks) => (hooks = h)

const SOURCES: Record<Source, { label: string; icon: string }> = {
  file: { label: t('tr.srcFile'), icon: 'file-media' },
  mic: { label: t('tr.srcMic'), icon: 'mic' },
  meet: { label: t('tr.srcMeet'), icon: 'organization' },
  note: { label: t('tr.srcNote'), icon: 'note' },
}
/** The kinds of transcript as the library's filter names them. */
const KINDS: Record<Source, string> = { meet: t('tr.kindMeet'), file: t('tr.kindFile'), mic: t('tr.kindMic'), note: t('tr.kindNote') }
const STAGES: [string, string][] = [
  ['decode', t('tr.stageDecode')],
  ['words', t('tr.stageWords')],
  ['speakers', t('tr.stageSpeakers')],
  ['save', t('tr.stageSave')],
]
/** Each stage's share of the bar: engine/jobs.py WEIGHTS. */
const WEIGHTS: Record<string, [number, number]> = { decode: [0, 0.1], words: [0.1, 0.6], speakers: [0.6, 0.95], save: [0.95, 1] }
const FORMATS: [string, string][] = [
  ['docx', 'Word · .docx'],
  ['md', 'Markdown · .md'],
  ['txt', `${t('tr.fmtText')} · .txt`],
  ['srt', `${t('tr.fmtSubs')} · .srt`],
  ['vtt', `${t('tr.fmtSubs')} · .vtt`],
  ['json', `${t('tr.fmtData')} · .json`],
]
/** Whisper's codes for the languages a person may name as their own, where it knows them. */
const CODES: Record<string, string> = {
  Russian: 'ru', Ukrainian: 'uk', German: 'de', French: 'fr', Spanish: 'es', Italian: 'it', Polish: 'pl', Portuguese: 'pt',
  Turkish: 'tr', Dutch: 'nl', Czech: 'cs', Japanese: 'ja', Chinese: 'zh', Korean: 'ko', Arabic: 'ar', Persian: 'fa',
  Kazakh: 'kk', Hebrew: 'he', Swedish: 'sv', Greek: 'el', Hungarian: 'hu', Romanian: 'ro', Bulgarian: 'bg', Finnish: 'fi',
  Danish: 'da', Norwegian: 'no', Serbian: 'sr', Croatian: 'hr', Slovak: 'sk', Lithuanian: 'lt', Latvian: 'lv', Estonian: 'et',
}

const tx = {
  rows: undefined as Row[] | undefined,
  query: '',
  /** The transcript open on the page; empty: the library. */
  openId: '',
  row: undefined as Row | undefined,
  transcript: undefined as Transcript | undefined,
  recorder: undefined as ChunkRecorder | undefined,
  language: 'auto',
  /** The delete button was tapped once: it asks. */
  deleting: false,
  /** The export menu is open. */
  exporting: false,
  /** "Transcribe again" was tapped once: it asks. */
  redoing: false,
  /** The same, for a transcript a lighter model wrote. */
  againing: false,
  /** The library shows one kind of transcript only; empty: every kind. */
  filter: '' as Source | '',
  /** Transcripts picked in the library, to delete together. */
  picked: new Set<string>(),
  /** The last one picked or let go, for Shift+click. */
  pickedLast: '',
  /** Deleting the picked (or the failed) was tapped once: it asks. */
  bulk: '' as '' | 'picked' | 'failed',
  /** A number of speakers tapped in a transcript: it asks before splitting again. */
  recount: 0,
  /** The line being fixed by hand: its index; -1, none (the text is plain to select and copy). */
  editing: -1,
}

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }

function meta(r: { created: string; duration: number; source: Source }, long = false): string {
  const parts = [formatDate(new Date(r.created), long ? DAY : DATE)]
  if (r.duration) parts.push(length(r.duration))
  parts.push(SOURCES[r.source]?.label ?? r.source)
  return parts.join(' · ')
}

// ---------------------------------------------------------------- new

const languages = (v: AppView): [string, string][] => {
  const own = CODES[v.settings.native]
  return [['auto', t('tr.auto')], ['en', languageName('English')], ...(own ? [[own, languageName(v.settings.native)] as [string, string]] : [])]
}

/** Files to the engine, read where they are; one opens as it is transcribed, several wait in the library. */
export async function transcribeFiles(files: File[]): Promise<void> {
  const ids: string[] = []
  for (const file of files) {
    const path = window.tutorHost.pathOf(file)
    if (!path) continue
    try {
      // The speakers are found by the model; a wrong count is set right on the transcript itself (speakersStrip).
      ids.push((await api<{ id: string }>('POST', '/transcripts', { path, language: tx.language === 'auto' ? null : tx.language, speakers: null })).id)
    } catch (error) {
      toast(`${file.name}: ${problem(error)}`, undefined, true)
    }
  }
  if (ids.length === 1) openTranscript(ids[0] as string)
  else if (ids.length > 1) {
    toast(t('tr.filesWaiting', { n: ids.length }))
    openTranscript('')
  }
}

const picker = el('input', {
  type: 'file',
  accept: 'audio/*,video/*,.mkv,.m4a,.opus,.flac',
  multiple: true,
  hidden: true,
  onchange: (event: Event) => {
    const input = event.target as HTMLInputElement
    void transcribeFiles([...(input.files ?? [])]).finally(() => (input.value = ''))
  },
})
document.body.append(picker)

/** Transcribe's own rows: the drop zone, the options, the microphone. */
export function newRows(v: AppView): HTMLElement[] {
  const zone = el(
    'div',
    { class: 'zone', role: 'button', tabindex: 0, onclick: () => picker.click(), onkeydown: (e: Event) => (e as KeyboardEvent).key === 'Enter' && picker.click() },
    icon('cloud-upload'),
    el('div', { class: 'zt' }, el('b', {}, t('tr.dropTitle')), el('small', {}, t('tr.dropNote', { time: minutesPerHour(v) >= 60 ? t('tr.anHour') : minutesText(minutesPerHour(v)) }))),
    btn(t('tr.pick'), event => (event.stopPropagation(), picker.click())),
  )
  return [
    zone,
    card('languages', t('tr.language'), [t('tr.languageNote')], seg(tx.language, languages(v), language => (tx.language = language))),
    micRow(),
  ]
}

function micRow(): HTMLElement {
  const r = tx.recorder
  if (!r) return card('mic', t('tr.micTitle'), [t('tr.micNote')], btn([el('i', { class: 'dot' }), t('tr.record')], () => void startMic(), 'rec'))
  return el(
    'div',
    { class: 'row live' },
    el('div', { class: 'l' }, el('span', { class: 'livehead' }, el('i', { class: 'dot pulse' }), t('tr.recording'), el('span', { class: 'mtime' }, clock(r.seconds))), el('span', { class: 'level' }, el('i'))),
    el('span', { class: 'kchg' }, linkBtn(t('common.cancel'), () => void cancelMic()), btn(t('tr.stopTranscribe'), () => void stopMic(), 'primary')),
  )
}

// The time and the level move on their own, whatever the page was drawn from.
window.setInterval(() => {
  const r = tx.recorder
  if (!r) return
  for (const tr of document.querySelectorAll('.mtime')) tr.textContent = clock(r.seconds)
  for (const l of document.querySelectorAll<HTMLElement>('.level i')) l.style.width = `${Math.round(r.level() * 100)}%`
}, 100)

async function startMic(): Promise<void> {
  const r = new ChunkRecorder(window.tutorHost.call, { source: 'mic', slice: 10_000, language: tx.language === 'auto' ? undefined : tx.language })
  try {
    await r.start()
    tx.recorder = r
    // The tray shows the red dot while it records.
    post({ type: 'micRecording', on: true })
  } catch (error) {
    toast(micTrouble(error), undefined, true)
  }
  redrawPage()
}

async function stopMic(): Promise<void> {
  const r = tx.recorder
  tx.recorder = undefined
  post({ type: 'micRecording', on: false })
  redrawPage()
  if (!r) return
  try {
    const id = await r.finish()
    if (r.lost) toast(t('tr.lostPiece'), undefined, true)
    openTranscript(id)
  } catch (error) {
    fault(error)
  }
}

async function cancelMic(): Promise<void> {
  const r = tx.recorder
  tx.recorder = undefined
  post({ type: 'micRecording', on: false })
  redrawPage()
  await r?.cancel()
}

// Files dropped anywhere in the window are transcribed with Transcribe's options.
const drop = el('div', { class: 'drop' }, el('div', {}, icon('cloud-upload'), el('b', {}, t('tr.dropHere'))))
document.body.append(drop)
let dragDepth = 0
const carriesFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files')
window.addEventListener('dragenter', event => {
  if (!carriesFiles(event)) return
  dragDepth++
  drop.classList.add('on')
})
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) drop.classList.remove('on')
})
window.addEventListener('dragover', event => event.preventDefault())
window.addEventListener('drop', event => {
  event.preventDefault()
  dragDepth = 0
  drop.classList.remove('on')
  const files = [...(event.dataTransfer?.files ?? [])]
  if (!files.length) return
  const v = hooks.view()
  // Without the engine the files have nowhere to go: Transcribe offers it.
  if (!v || !running(v)) return hooks.setup()
  void transcribeFiles(files)
})

// ---------------------------------------------------------------- the library

let searchTimer: number | undefined
/** When the library was last read. */
let rowsAt = 0

async function loadRows(): Promise<void> {
  try {
    const rows = await api<Row[]>('GET', `/transcripts?q=${encodeURIComponent(tx.query)}`)
    const changed = JSON.stringify(rows) !== JSON.stringify(tx.rows)
    const first = !tx.rows
    tx.rows = rows
    rowsAt = Date.now()
    // Picked ones gone meanwhile (deleted, kept no longer) are let go.
    for (const id of tx.picked) if (!rows.some(r => r.id === id)) tx.picked.delete(id)
    // The first reading also draws the Recordings page's numbers.
    if (changed && ((hooks.shown() && !tx.openId) || first)) redrawPage()
  } catch {
    // the engine is away; the page says so from the view
  }
}

/** The open transcript's title, for the bar's crumb (2026-12-09, the owner: "не видно, где ты находишься"); empty: the library. */
export const openTitle = (): string => (tx.openId ? (tx.transcript?.title ?? (tx.row?.id === tx.openId ? tx.row.title : '')) : '')

/** A transcript is open, not the library: the bar's crumb then leads back to it. */
export const transcriptOpen = () => !!tx.openId

export function transcriptsBody(v: AppView): HTMLElement[] {
  if (!installed(v)) return [row(t('tr.needEngine'), [t('tr.needEngineNote')], linkBtn(t('tr.transcribeLink'), () => hooks.setup()))]
  if (!running(v)) return [row(t('speech.starting'), [t('tr.startingNote')], null)]
  return tx.openId ? transcriptPage(v) : libraryPage(v)
}

function libraryPage(v: AppView): HTMLElement[] {
  const kb = v.speech.health?.kbDir
  return [
    el(
      'div',
      { class: 'tools' },
      el(
        'label',
        { class: 'search' },
        icon('search'),
        el('input', {
          type: 'search',
          placeholder: t('tr.search'),
          value: tx.query,
          oninput: (event: Event) => {
            tx.query = (event.target as HTMLInputElement).value
            window.clearTimeout(searchTimer)
            searchTimer = window.setTimeout(() => void loadRows(), 200)
          },
        }),
      ),
      btn([icon('add'), t('tr.new')], () => hooks.setup(), '', t('tr.newTitle')),
    ),
    kb === '' ? aside('book-open', t('tr.needKb'), ' ', linkBtn(t('tr.choose'), () => void pickKb())) : null,
    speakersMissing(v, () => hooks.setup()),
    filters(),
    bulkBar(),
    list(v),
  ].filter((n): n is HTMLElement => n !== null)
}

function list(v: AppView): HTMLElement {
  const all = tx.rows
  if (!all) return el('ul', { class: 'tl' }, el('li', { class: 'empty' }, t('tr.openingLib')))
  if (!all.length && !tx.query) {
    const tip = (glyph: string, ...text: (Node | string)[]) => el('li', {}, icon(glyph), el('span', {}, ...text))
    return el(
      'div',
      { class: 'tempty' },
      el('b', {}, t('tr.emptyTitle')),
      el(
        'ul',
        {},
        tip('cloud-upload', t('tr.tipDrop')),
        tip('mic', t('tr.tipMic')),
        tip('note', ...phrase(t('tr.tipNote'), { keys: caps(v.settings.noteKey) })),
        tip('organization', t('tr.tipMeet')),
      ),
    )
  }
  const rows = shownRows()
  if (!rows.length) return el('ul', { class: 'tl' }, el('li', { class: 'empty' }, t('tr.nothing')))
  const out = el('ul', { class: tx.picked.size ? 'tl picking' : 'tl' })
  for (const m of byMonth(rows)) {
    out.append(el('li', { class: 'month' }, el('b', {}, monthName(m.month)), el('small', {}, [t('tr.count', { n: m.count }), m.seconds ? length(m.seconds) : ''].filter(Boolean).join(' · '))))
    for (const r of m.rows) out.append(item(r))
  }
  return out
}

/** The library's rows the filter lets through. */
const shownRows = (): Row[] => (tx.rows ?? []).filter(r => !tx.filter || r.source === tx.filter)

/** "December 2026", in the interface's language. */
function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return ''
  const name = new Date(y, m - 1, 1).toLocaleDateString(uiLanguage(), { month: 'long', year: 'numeric' })
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** One transcript of the library: a tick to pick it (Ctrl+click and Shift+click too), the rest opens it. */
function item(r: Row): HTMLElement {
  const picked = tx.picked.has(r.id)
  const tick = el(
    'button',
    { class: `tick${picked ? ' on' : ''}`, role: 'checkbox', 'aria-checked': String(picked), title: t('tr.pickOne'), 'aria-label': t('tr.pickOne'), onclick: (e: Event) => pick(r.id, e as MouseEvent) },
    picked ? icon('check') : null,
  )
  return el(
    'li',
    { class: picked ? 'picked' : '' },
    el(
      'button',
      {
        class: 'ti',
        onclick: (e: Event) => {
          const m = e as MouseEvent
          if (m.ctrlKey || m.metaKey || m.shiftKey || tx.picked.size) return pick(r.id, m)
          openTranscript(r.id)
        },
      },
      el('span', { class: 'src' }, icon(SOURCES[r.source]?.icon ?? 'file')),
      el('span', { class: 'tm' }, el('b', {}, r.title), el('small', {}, meta(r)), r.snippet ? snippet(r.snippet) : null),
      statusChip(r),
    ),
    tick,
  )
}

function pick(id: string, e?: MouseEvent): void {
  const rows = shownRows()
  const from = rows.findIndex(r => r.id === tx.pickedLast)
  const to = rows.findIndex(r => r.id === id)
  const on = !tx.picked.has(id)
  if (e?.shiftKey && from >= 0 && to >= 0) {
    for (const r of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) tx.picked.add(r.id)
  } else if (on) tx.picked.add(id)
  else tx.picked.delete(id)
  tx.pickedLast = id
  tx.bulk = ''
  redrawPage()
}

/** The kinds of transcript there are, as chips over the list; shown once the library holds two kinds. */
function filters(): HTMLElement | null {
  const kinds = [...new Set((tx.rows ?? []).map(r => r.source))]
  if (kinds.length < 2) return null
  const chipOf = (kind: Source | '', label: string) =>
    el('button', { class: `chip fchip${tx.filter === kind ? ' on' : ''}`, onclick: () => ((tx.filter = kind), tx.picked.clear(), (tx.bulk = ''), redrawPage()) }, label)
  const order: Source[] = ['meet', 'file', 'mic', 'note']
  return el('div', { class: 'filters' }, chipOf('', t('tr.kindAll')), ...order.filter(k => kinds.includes(k)).map(k => chipOf(k, KINDS[k])))
}

/** What is picked, or the failed ones, deleted together after one question. */
function bulkBar(): HTMLElement | null {
  const failed = (tx.rows ?? []).filter(r => r.status === 'failed')
  if (!tx.picked.size && !failed.length) return null
  if (tx.bulk) {
    const ids = tx.bulk === 'picked' ? [...tx.picked] : failed.map(r => r.id)
    return el(
      'div',
      { class: 'bulk' },
      el('small', {}, t('tr.bulkAsk', { n: ids.length })),
      btn(t('tr.delete'), () => void removeMany(ids), 'danger'),
      linkBtn(t('tr.keep'), () => ((tx.bulk = ''), redrawPage())),
    )
  }
  if (tx.picked.size) {
    return el(
      'div',
      { class: 'bulk' },
      el('b', {}, t('tr.picked', { n: tx.picked.size })),
      btn([icon('trash'), t('tr.delete')], () => ((tx.bulk = 'picked'), redrawPage())),
      linkBtn(t('tr.pickAll'), () => (shownRows().forEach(r => tx.picked.add(r.id)), redrawPage())),
      linkBtn(t('common.cancel'), () => (tx.picked.clear(), redrawPage())),
    )
  }
  return el('div', { class: 'bulk quiet' }, el('small', {}, t('tr.failedCount', { n: failed.length })), linkBtn(t('tr.deleteFailed'), () => ((tx.bulk = 'failed'), redrawPage())))
}

async function removeMany(ids: string[]): Promise<void> {
  tx.bulk = ''
  let gone = 0
  let held = 0
  for (const id of ids) {
    try {
      await api('DELETE', `/transcripts/${id}`)
      gone++
    } catch {
      // one being made right now stays (the engine says 409)
      held++
    }
    tx.picked.delete(id)
  }
  toast(held ? t('tr.deletedSome', { n: gone, held }) : t('tr.deletedMany', { n: gone }))
  await loadRows()
  redrawPage()
}

/** For the Recordings page: the library read once, so its numbers show there too. */
export function libraryRows(v: AppView): Row[] | undefined {
  if ((!tx.rows || Date.now() - rowsAt > 30_000) && running(v) && !tx.query) void loadRows()
  return tx.query ? undefined : tx.rows
}

/** The library's numbers on the Recordings page: this month and in all. */
export function libraryStats(v: AppView): { count: number; line: string } | null {
  const rows = libraryRows(v)
  if (!rows?.length) return null
  const s = stats(rows)
  const month = s.monthCount ? t('tr.statMonth', { n: s.monthCount, time: length(s.monthSeconds) }) : t('tr.statNoMonth')
  return { count: s.count, line: `${month} · ${t('tr.statAll', { n: s.count, time: length(s.seconds) })}` }
}

/** The search marks the found words with [ ]; they become marks. */
function snippet(text: string): HTMLElement {
  const out = el('span', { class: 'snip' })
  for (const part of text.split(/(\[[^\]]*\])/)) {
    if (part.startsWith('[') && part.endsWith(']')) out.append(el('mark', {}, part.slice(1, -1)))
    else if (part) out.append(part)
  }
  return out
}

function statusChip(r: Row): HTMLElement | null {
  if (r.status === 'done') return null
  if (r.status === 'failed') return el('span', { class: 'chip bad' }, t('tr.failed'))
  if (r.status === 'recording') return el('span', { class: 'chip rec' }, el('i', { class: 'dot pulse' }), t('tr.recordingChip'))
  if (r.status === 'queued') return el('span', { class: 'chip off' }, t('tr.waiting'))
  return el('span', { class: 'chip lit' }, `${Math.round(r.progress * 100)}%`)
}

// ---------------------------------------------------------------- a transcript

/** Opens a transcript on the Transcripts page; an empty id, the library. */
export function openTranscript(id: string): void {
  if (id !== tx.openId) stopPlayer()
  tx.openId = id
  post({ type: 'transcriptShown', id })
  tx.deleting = tx.exporting = tx.redoing = tx.againing = false
  tx.recount = 0
  tx.editing = -1
  if (id && tx.row?.id !== id) {
    tx.row = undefined
    tx.transcript = undefined
  }
  if (id) void loadTranscript()
  else void loadRows()
  if (hooks.shown()) redrawPage()
  else hooks.show()
}

/** Back from a transcript to the library; false when the library is what shows. */
export function backToList(): boolean {
  if (!tx.openId) return false
  openTranscript('')
  return true
}

/** The page closed: the sound stops. */
export function leaveTranscripts(): void {
  stopPlayer()
  post({ type: 'transcriptShown', id: '' })
}

const busy = (status?: string) => status === 'queued' || status === 'working'

async function loadTranscript(): Promise<void> {
  const id = tx.openId
  try {
    const r = await api<{ row: Row; transcript: Transcript | null }>('GET', `/transcripts/${id}`)
    if (id !== tx.openId) return
    const before = tx.row?.id === id ? tx.row : undefined
    tx.row = r.row
    if (r.transcript || r.row.status !== 'done') tx.transcript = r.transcript ?? undefined
    pace.see(r.row)
    if (!hooks.shown()) return
    if (r.row.status === 'done' && before?.status === 'done') return
    // Still on its way: only the card moves, the page stays as it is.
    const card = document.querySelector<HTMLElement>('.progress')
    if (card && busy(before?.status) && busy(r.row.status)) return updateProgress(card, r.row)
    redrawPage()
  } catch (error) {
    if (error instanceof SpeechError && error.status === 404) openTranscript('')
  }
}

function transcriptPage(v: AppView): HTMLElement[] {
  const r = tx.row
  if (!r || r.id !== tx.openId) return [el('p', { class: 'opening' }, t('tr.opening'))]
  const tr = tx.transcript
  const title = el('h2', {
    class: 'ttitle',
    contenteditable: tr ? 'plaintext-only' : false,
    spellcheck: 'false',
    title: tr ? t('tr.rename') : undefined,
    onkeydown: (event: Event) => {
      const e = event as KeyboardEvent
      if (e.key === 'Enter') (e.preventDefault(), (e.target as HTMLElement).blur())
      if (e.key === 'Escape') (e.preventDefault(), ((e.target as HTMLElement).textContent = tr?.title ?? r.title), (e.target as HTMLElement).blur())
    },
    onblur: (event: Event) => {
      const node = event.target as HTMLElement
      const text = node.textContent?.trim() ?? ''
      if (tr && text && text !== tr.title) void patch({ title: text }).then(() => void loadRows())
      else node.textContent = tr?.title ?? r.title
    },
  })
  title.textContent = tr?.title ?? r.title
  const head = el('div', { class: 'thead' }, title, el('small', { class: 'tmeta' }, meta(tr ?? r, true)))
  if (r.status !== 'done' || !tr) {
    stopPlayer()
    return [head, progressCard(r)]
  }
  return [head, actions(tr), ...notices(v, r, tr), speakersStrip(v, tr), recountRow(v, tr), utterances(tr), player(v, tr)].filter((n): n is HTMLElement => n !== null)
}

function progressCard(r: Row): HTMLElement {
  if (r.status === 'failed') {
    return el(
      'div',
      { class: 'card bad' },
      el('b', {}, t('tr.couldNot')),
      el('small', {}, r.error),
      el(
        'div',
        { class: 'cardbtns' },
        btn(t('common.tryAgain'), async () => {
          try {
            await api('POST', `/transcripts/${r.id}/retry`)
            void loadTranscript()
          } catch (error) {
            fault(error)
          }
        }),
        linkBtn(t('tr.delete'), () => void remove(r.id)),
      ),
    )
  }
  if (r.status === 'recording') return el('div', { class: 'card' }, el('b', {}, el('i', { class: 'dot pulse' }), ' ', t('tr.recording')), el('small', {}, t('tr.afterStop')))
  const card = el(
    'div',
    { class: 'card progress' },
    el('b', { class: 'plead' }),
    el('span', { class: 'track' }, el('i')),
    el('small', { class: 'pstat' }),
    el('ol', { class: 'stages' }, ...STAGES.map(([, label]) => el('li', {}, label))),
    el('small', { class: 'pbusy', hidden: true }),
    el('small', { class: 'pnote' }, t('tr.background')),
  )
  updateProgress(card, r)
  return card
}

function updateProgress(card: HTMLElement, r: Row): void {
  // Waiting for Groq's hour stands where the words are: they go on after it.
  const waiting = r.stage === 'waiting'
  const at = STAGES.findIndex(s => s[0] === (waiting ? 'words' : r.stage))
  const lead = card.querySelector('.plead')
  if (lead) lead.textContent = r.status === 'queued' ? t('tr.waitingTurn') : waiting ? t('tr.waitingGroq') : `${STAGES[at]?.[1] ?? t('tr.starting')}…`
  const track = card.querySelector<HTMLElement>('.track')
  track?.classList.toggle('live', r.status === 'working')
  const fill = track?.firstElementChild as HTMLElement | null
  if (fill) fill.style.width = `${(r.progress * 100).toFixed(1)}%`
  const line = card.querySelector('.pstat')
  if (line) line.textContent = progressLine(r)
  card.querySelectorAll('.stages li').forEach((li, i) => (li.className = i < at ? 'done' : i === at ? 'now' : ''))
  // The card busy with other programs: said while it lasts, as Translate says Fast stood in.
  const held = card.querySelector<HTMLElement>('.pbusy')
  const why = r.status === 'working' ? r.ran?.why : undefined
  if (held) {
    const groq = r.status === 'working' && r.ran?.device === 'groq'
    held.hidden = why !== 'lighter' && why !== 'processor' && why !== 'offline' && why !== 'limit' && !groq
    held.textContent = groq ? t('tr.byGroqNow') : why === 'offline' ? t('tr.groqOffline') : why === 'limit' ? t('tr.groqLimit') : why === 'lighter' ? t('tr.busyLighter', { model: modelLabel(r.ran?.model) }) : why === 'processor' ? t('tr.busyProcessor') : ''
  }
}

/** A speech model's name as the Models page writes it. */
const modelLabel = (name = '') => MODELS.find(m => m.name === name)?.label ?? name

/** "23 of 64 min · about 2 min left", "40%", or what it waits for. */
function progressLine(r: Row): string {
  if (r.status === 'queued') return t('tr.startsAfter')
  if (r.stage === 'waiting') return r.until ? t('tr.goesOnAt', { time: new Date(r.until * 1000).toLocaleTimeString(uiLanguage(), { hour: '2-digit', minute: '2-digit' }) }) : t('tr.goesOnSoon')
  const [a, b] = WEIGHTS[r.stage] ?? [0, 1]
  const part = Math.min(1, Math.max(0, (r.progress - a) / (b - a)))
  const parts: string[] = []
  if (r.stage === 'words' && part === 0) parts.push(t('tr.loadingModel'))
  else if (r.stage === 'words' && r.duration && r.source !== 'meet') parts.push(position(part * r.duration, r.duration))
  // The whole job's share, as the bar above and the sidebar show it (the stage's own read as another number, 2026-11-10).
  else if (part > 0) parts.push(`${Math.round(r.progress * 100)}%`)
  // Not said while a stage stands still (a model loading): any number then would be a guess.
  const left = part > 0 ? pace.left(r) : ''
  if (left) parts.push(left)
  return parts.join(' · ')
}

function position(at: number, total: number): string {
  return total >= 120 ? t('tr.posMin', { at: Math.floor(at / 60), total: Math.round(total / 60) }) : t('tr.posClock', { at: clock(at), total: clock(total) })
}

/** The bar's recent positions, to tell how fast it goes now (stages differ in speed). */
const pace = {
  id: '',
  seen: [] as [number, number][],
  see(r: Row): void {
    const now = Date.now()
    if (this.id !== r.id) (this.id = r.id), (this.seen = [])
    this.seen = this.seen.filter(([tr, p]) => now - tr < 30_000 && p <= r.progress)
    this.seen.push([now, r.progress])
  },
  left(r: Row): string {
    const first = this.seen[0]
    if (this.id !== r.id || !first) return ''
    const spent = (Date.now() - first[0]) / 1000
    const done = r.progress - first[1]
    if (spent < 8 || done < 0.01) return ''
    const left = ((1 - r.progress) * spent) / done
    return left < 60 ? t('tr.underMinute') : t('tr.minLeft', { n: Math.round(left / 60) })
  },
}

async function patch(changes: unknown): Promise<void> {
  try {
    const tr = await api<Transcript>('PATCH', `/transcripts/${tx.openId}`, changes)
    const recount = tr.utterances.length !== tx.transcript?.utterances.length
    tx.transcript = tr
    if (recount) redrawPage()
  } catch (error) {
    fault(error)
  }
}

function actions(tr: Transcript): HTMLElement {
  // The part selected when there is one (it is read as the button is pressed down, before the click can let it go), else the whole text.
  let chosen = ''
  const copy = btn([icon('copy'), t('common.copy')], async () => {
    try {
      const part = chosen
      chosen = ''
      await window.tutorHost.call({ call: 'copy', text: part || (await api<string>('GET', `/transcripts/${tr.id}/text?format=txt`)) })
      toast(t(part ? 'tr.copiedPart' : 'tr.copied'))
    } catch (error) {
      fault(error)
    }
  })
  copy.addEventListener('mousedown', () => (chosen = selectedText()))
  copy.title = t('tr.copyTitle')
  const menu = tx.exporting
    ? el(
        'div',
        { class: 'menu', role: 'menu' },
        ...FORMATS.map(([format, label]) =>
          el(
            'button',
            {
              class: 'mi',
              role: 'menuitem',
              onclick: async () => {
                tx.exporting = false
                redrawPage()
                try {
                  const path = (await window.tutorHost.call({ call: 'exportTranscript', id: tr.id, format, name: tr.title })) as string | null
                  if (path) toast(t('tr.saved', { file: fileName(path) }), showFile(path))
                } catch (error) {
                  fault(error)
                }
              },
            },
            label,
          ),
        ),
      )
    : null
  const exporter = el(
    'span',
    { class: 'menuwrap' },
    btn([icon('desktop-download'), t('tr.export'), icon('chevron-down')], event => {
      event.stopPropagation()
      tx.exporting = !tx.exporting
      redrawPage()
    }),
    menu,
  )
  const toKb =
    tr.source !== 'note'
      ? btn([icon('book'), t('tr.toKb')], async () => {
          try {
            const { path } = await api<{ path: string }>('POST', `/transcripts/${tr.id}/to-kb`)
            toast(t('tr.inKb', { file: fileName(path) }), showFile(path))
          } catch (error) {
            const choose = error instanceof SpeechError && error.status === 409
            toast(problem(error), choose ? { label: t('tr.chooseFolder'), run: () => void pickKb() } : undefined, true)
          }
        })
      : null
  const del = tx.deleting
    ? el(
        'span',
        { class: 'confirm' },
        el('small', {}, t('tr.deleteAsk')),
        btn(t('tr.delete'), () => void remove(tr.id), 'danger'),
        linkBtn(t('tr.keep'), () => ((tx.deleting = false), redrawPage())),
      )
    : el('button', { class: 'ib del', title: t('tr.delete'), 'aria-label': t('tr.delete'), onclick: () => ((tx.deleting = true), redrawPage()) }, icon('trash'))
  return el('div', { class: 'tools tacts' }, copy, exporter, toKb, el('span', { class: 'gap' }), del)
}

// An open export menu closes on any click elsewhere.
window.addEventListener('click', event => {
  if (!tx.exporting || (event.target as Element).closest?.('.menuwrap')) return
  tx.exporting = false
  redrawPage()
})

async function remove(id: string): Promise<void> {
  try {
    await api('DELETE', `/transcripts/${id}`)
    toast(t('tr.deleted'))
    openTranscript('')
  } catch (error) {
    fault(error)
  }
}

function notices(v: AppView, r: Row, tr: Transcript): HTMLElement[] {
  const out: HTMLElement[] = []
  const note = tr.note
  if (note) {
    out.push(
      aside('book-open', ...phrase(t('tr.inKb'), { file: el('b', {}, fileName(note)) }), ' ', linkBtn(t('tr.open'), () => post({ type: 'openPath', path: note })), linkBtn(t('tr.showInFolder'), () => post({ type: 'showInFolder', path: note }))),
    )
  }
  if (tr.noteError) out.push(aside('info', tr.noteError, ' ', linkBtn(t('tr.chooseFolder'), () => void pickKb())))
  if (r.error) out.push(aside('circle-alert', r.error))
  const lighter = lighterNotice(r, tr)
  if (lighter) out.push(lighter)
  const speakers = speakersNotice(v, tr)
  if (speakers) out.push(speakers)
  // Who spoke when by Meet's own captions (the extension), not the voice model.
  if (tr.speakersBy === 'meet') out.push(aside('users', t('tr.namesFromMeet')))
  return out
}

/** Written by a lighter model while the graphics card was busy: said, with Transcribe again where its sound allows it. */
function lighterNotice(r: Row, tr: Transcript): HTMLElement | null {
  // What left the computer says so, as the card and the dictation panel do.
  if (tr.by === 'groq' || r.by === 'groq') return aside('cloud', t('tr.byGroqDone'))
  if (r.ran?.why !== 'lighter' && r.ran?.why !== 'offline' && r.ran?.why !== 'limit') return null
  const said = r.ran.why === 'offline' ? t('tr.groqOfflineDone', { model: modelLabel(r.ran.model) }) : r.ran.why === 'limit' ? t('tr.groqLimitDone', { model: modelLabel(r.ran.model) }) : t('tr.lighterDone', { model: modelLabel(r.ran.model) })
  // A meeting's two tracks are not kept apart, so it cannot be recognized again.
  if (tr.source === 'meet') return aside('info', said)
  if (tx.againing) {
    return aside(
      'info',
      tr.edited ? t('tr.editsLost') : t('tr.goOn'),
      ' ',
      linkBtn(t('tr.again'), () => void transcribeAgain(tr.id)),
      linkBtn(t('common.notNow'), () => ((tx.againing = false), redrawPage())),
    )
  }
  return aside('info', `${said} ${t('tr.lighterAgain')}`, ' ', linkBtn(t('tr.again'), () => ((tx.againing = true), redrawPage())))
}

async function transcribeAgain(id: string): Promise<void> {
  tx.againing = false
  try {
    await api('POST', `/transcripts/${id}/again`)
    if (tx.openId === id && tx.row) {
      tx.row = { ...tx.row, status: 'queued', progress: 0, stage: '' }
      redrawPage()
    }
  } catch (error) {
    fault(error)
  }
}

/** Can this transcript be split by speaker now, and how: from its words, or only by recognizing it anew. */
function splitWay(tr: Transcript): 'words' | 'redo' | null {
  if (tr.source === 'note' || tr.speakersStatus === 'ok') return null
  if (tr.hasWords) return 'words'
  return tr.source === 'file' || tr.source === 'mic' ? 'redo' : null
}

/** Speakers missing from a transcript: what to do about it, right where it shows. */
function speakersNotice(v: AppView, tr: Transcript): HTMLElement | null {
  if (tr.source === 'note' || tr.speakersStatus === 'ok' || tr.speakersStatus === 'single') return null
  // "Me" is the name the engine gives the microphone's track (stored in the transcript), so it stays as drawn.
  const meet = tr.source === 'meet' ? ` ${t('tr.meetNote')}` : ''
  const why =
    tr.speakersStatus === 'failed'
      ? t('tr.whyFailed')
      : tr.speakersStatus === 'no-part'
        ? `${t('tr.whyNoPart')}${meet}`
        : `${t('tr.whyNoKey')}${meet}`
  const missing = speakersMissing(v, () => hooks.setup())
  if (missing) return aside('users', why, ' ', linkBtn(t('tr.setUpSpeakers'), () => hooks.setup()))
  const way = splitWay(tr)
  if (!way) return aside('users', `${why} ${t('tr.noWords')}`)
  const run = () => void splitSpeakers(tr.id)
  if (way === 'words') return aside('users', `${why} ${t('tr.noRecog')}`, ' ', linkBtn(t('tr.split'), run))
  // Made before the words' times were kept: only a full new pass can split it.
  const minutes = Math.max(1, Math.round((tr.duration / 3600) * minutesPerHour(v)))
  if (tx.redoing) {
    return aside(
      'users',
      tr.edited ? t('tr.editsLost') : t('tr.goOn'),
      ' ',
      linkBtn(t('tr.again'), run),
      linkBtn(t('common.notNow'), () => ((tx.redoing = false), redrawPage())),
    )
  }
  return aside('users', `${why} ${t('tr.redoTime', { n: minutes })}`, ' ', linkBtn(t('tr.again'), () => ((tx.redoing = true), redrawPage())))
}

async function splitSpeakers(id: string, speakers?: number): Promise<void> {
  tx.redoing = false
  tx.recount = 0
  try {
    await api('POST', `/transcripts/${id}/speakers`, speakers ? { speakers } : {})
    if (tx.openId === id && tx.row) {
      tx.row = { ...tx.row, status: 'queued', progress: 0, stage: '' }
      redrawPage()
    }
  } catch (error) {
    fault(error)
  }
}

function speakerClass(tr: Transcript, key: string): string {
  if (key === 'me') return 'sp-me'
  return `sp-${(Object.keys(tr.speakers).filter(k => k !== 'me').indexOf(key) % 6) + 1}`
}

/** The speakers as chips, each renamed in place; their names change in the text at once. */
function speakersStrip(_v: AppView, tr: Transcript): HTMLElement | null {
  const keys = Object.keys(tr.speakers)
  if (keys.length < 2) return null
  const strip = el('div', { class: 'spk' })
  for (const key of keys) {
    const name = tr.speakers[key]?.name ?? key
    const chipNode = el('button', { class: `chip sp ${speakerClass(tr, key)}`, title: t('tr.rename') }, el('i', { class: 'sw' }), name)
    chipNode.addEventListener('click', () => {
      const input = el('input', { type: 'text', class: 'field', value: name, 'aria-label': t('tr.speakerName') })
      let done = false
      const finish = (keep: boolean) => {
        if (done) return
        done = true
        const next = input.value.trim()
        const s = tr.speakers[key]
        if (keep && next && s && next !== s.name) {
          s.name = next
          void patch({ speakers: { [key]: next } })
          for (const who of document.querySelectorAll<HTMLElement>(`.who[data-speaker="${key}"]`)) who.textContent = next
          chipNode.lastChild!.textContent = next
        }
        input.replaceWith(chipNode)
      }
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') finish(true)
        if (event.key === 'Escape') (event.preventDefault(), finish(false))
      })
      input.addEventListener('blur', () => finish(true))
      chipNode.replaceWith(input)
      input.select()
    })
    strip.append(chipNode)
  }
  strip.append(el('small', {}, t('tr.tapRename')))
  return strip
}

/** The voices the model told apart (Me, a meeting's microphone, not counted: it is its own track). */
const voices = (tr: Transcript) => Object.keys(tr.speakers).filter(k => k !== 'me').length

/**
 * The number of speakers set right on the transcript itself (2026-12-09, the owner: one setting for every
 * recording made no sense, as each has its own count): split again from the words kept, in minutes, the text
 * as it is; names given by hand go back to "Speaker N", the asking says so.
 */
function recountRow(v: AppView, tr: Transcript): HTMLElement | null {
  if (tr.source === 'note' || !tr.hasWords || tr.speakersBy === 'meet') return null
  if (tr.speakersStatus !== 'ok' && tr.speakersStatus !== 'single') return null
  if (speakersMissing(v, () => hooks.setup())) return null
  const now = voices(tr)
  if (tx.recount) {
    const n = tx.recount
    return el(
      'div',
      { class: 'recount' },
      el('small', {}, t('tr.recountAsk', { n })),
      btn(t('tr.recountGo'), () => void splitSpeakers(tr.id, n), 'primary'),
      linkBtn(t('common.notNow'), () => ((tx.recount = 0), redrawPage())),
    )
  }
  const counts = [1, 2, 3, 4, 5, 6].filter(n => n !== now)
  return el(
    'div',
    { class: 'recount' },
    el('small', {}, t(tr.source === 'meet' ? 'tr.recountMeet' : 'tr.recountTitle')),
    ...counts.map(n => el('button', { class: 'chip fchip', onclick: () => ((tx.recount = n), redrawPage()) }, String(n))),
  )
}

function speakerMenu(tr: Transcript, i: number, label: HTMLElement): void {
  document.querySelector('.whomenu')?.remove()
  const menu = el(
    'div',
    { class: 'menu whomenu', role: 'menu' },
    ...Object.entries(tr.speakers).map(([key, s]) =>
      el(
        'button',
        {
          class: `mi ${speakerClass(tr, key)}`,
          role: 'menuitem',
          onclick: () => {
            menu.remove()
            const u = tr.utterances[i]
            if (!u || u.speaker === key) return
            u.speaker = key
            void patch({ utterances: { [i]: { speaker: key } } }).then(redrawPage)
          },
        },
        el('i', { class: 'sw' }),
        s.name,
      ),
    ),
  )
  label.after(menu)
  window.setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }))
}

/**
 * Who said what. The text is plain (2026-12-09): a selection runs over as many lines as the person drags,
 * and Ctrl+C copies it with who and when (copyFromTranscript). A line is fixed by hand only once its pencil
 * is tapped: a name or a term heard wrong before it goes to a document, the speaker set right by the name.
 */
function utterances(tr: Transcript): HTMLElement {
  const many = Object.keys(tr.speakers).length > 1
  const list = el('div', { class: 'utts' })
  tr.utterances.forEach((u: Utterance, i: number) => {
    const first = i === 0 || tr.utterances[i - 1]?.speaker !== u.speaker
    const editing = tx.editing === i
    const text = el('div', { class: `ut${editing ? ' editing' : ''}`, contenteditable: editing ? 'plaintext-only' : false, spellcheck: 'false' })
    text.textContent = u.text
    if (editing) {
      text.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey) (event.preventDefault(), text.blur())
        if (event.key === 'Escape') (event.preventDefault(), (text.textContent = tr.utterances[i]?.text ?? ''), text.blur())
      })
      text.addEventListener('blur', () => {
        const value = text.textContent?.trim() ?? ''
        const now = tr.utterances[i]
        tx.editing = -1
        text.contentEditable = 'false'
        text.classList.remove('editing')
        if (now && value !== now.text) {
          now.text = value
          void patch({ utterances: { [i]: { text: value } } })
        }
      })
      window.setTimeout(() => {
        if (tx.editing !== i) return
        text.focus()
        // The caret at the end, as a field opened to type into.
        const range = document.createRange()
        range.selectNodeContents(text)
        range.collapse(false)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
      })
    }
    const fix = el('button', { class: 'ib ued', title: t('tr.fixLine'), 'aria-label': t('tr.fixLine'), onclick: () => ((tx.editing = i), redrawPage()) }, icon('edit'))
    const who = many && first ? el('button', { class: 'who', 'data-speaker': u.speaker, title: t('tr.anotherSpeaker') }, tr.speakers[u.speaker]?.name ?? u.speaker) : null
    who?.addEventListener('click', event => (event.stopPropagation(), speakerMenu(tr, i, who)))
    list.append(
      el(
        'div',
        { class: `utt${first ? ' first' : ''}${who ? ' has-who' : ''}${i === heard ? ' now' : ''} ${speakerClass(tr, u.speaker)}`, 'data-i': String(i) },
        el('button', { class: 'at', title: t('tr.listenFrom'), onclick: () => seek(u.start) }, clock(u.start)),
        el('div', { class: 'ub' }, who, text),
        editing ? null : fix,
      ),
    )
  })
  return list
}

/** The part of the transcript selected, as who said what and when; empty when nothing of its lines is selected. */
function selectedText(): string {
  const tr = tx.transcript
  const sel = window.getSelection()
  if (!tr || !tx.openId || !sel || sel.isCollapsed || !sel.rangeCount) return ''
  const range = sel.getRangeAt(0)
  const box = document.querySelector('.utts')
  if (!box || !range.intersectsNode(box)) return ''
  const at = range.commonAncestorContainer
  // A line being fixed copies as any field does.
  if ((at instanceof Element ? at : at.parentElement)?.closest('.ut.editing')) return ''
  const many = Object.keys(tr.speakers).length > 1
  const pieces: Piece[] = []
  for (const line of box.querySelectorAll<HTMLElement>('.utt')) {
    const ut = line.querySelector<HTMLElement>('.ut')
    if (!ut || !range.intersectsNode(ut)) continue
    const part = document.createRange()
    part.selectNodeContents(ut)
    if (ut.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset)
    if (ut.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset)
    const u = tr.utterances[Number(line.dataset.i)]
    if (u) pieces.push({ who: many ? (tr.speakers[u.speaker]?.name ?? u.speaker) : '', at: clock(u.start), text: part.toString() })
  }
  return copiedText(pieces)
}

/** Ctrl+C over the transcript's lines: who said what and when, not the page's buttons and times. */
document.addEventListener('copy', event => {
  const text = selectedText()
  if (!text) return
  event.preventDefault()
  event.clipboardData?.setData('text/plain', text)
})

// ---------------------------------------------------------------- the sound

/** The sound of the open transcript: one element kept outside the page, so a redraw never stops it. */
let audio: HTMLAudioElement | undefined
let audioId = ''
/** The utterance being heard. */
let heard = -1

function stopPlayer(): void {
  audio?.pause()
  audio?.removeAttribute('src')
  audio = undefined
  audioId = ''
  heard = -1
}

function soundOf(v: AppView, tr: Transcript): HTMLAudioElement {
  if (audio && audioId === tr.id) return audio
  stopPlayer()
  const a = new Audio(`http://127.0.0.1:${v.speech.port}/transcripts/${encodeURIComponent(tr.id)}/audio`)
  a.preload = 'metadata'
  const sync = () => {
    for (const p of document.querySelectorAll<HTMLElement>('.player')) {
      const playing = !a.paused
      p.classList.toggle('playing', playing)
      p.querySelector('.pp')?.replaceChildren(icon(playing ? 'debug-pause' : 'play'))
      const time = p.querySelector('.ptime')
      if (time) time.textContent = `${clock(a.currentTime)} / ${clock(tr.duration)}`
      const range = p.querySelector<HTMLInputElement>('.scrub')
      if (range && document.activeElement !== range) range.value = String(Math.round(a.currentTime * 10))
    }
    mark(tr, a.currentTime, !a.paused)
  }
  a.addEventListener('play', sync)
  a.addEventListener('pause', sync)
  a.addEventListener('timeupdate', sync)
  audio = a
  audioId = tr.id
  return a
}

function seek(at: number): void {
  if (!audio) return
  audio.currentTime = Math.max(0, at - 0.3)
  void audio.play()
}

const SPEEDS = [1, 1.25, 1.5, 2]

function player(v: AppView, tr: Transcript): HTMLElement {
  const a = soundOf(v, tr)
  const playing = !a.paused
  const range = el('input', { type: 'range', class: 'scrub', min: 0, max: Math.round(tr.duration * 10), value: Math.round(a.currentTime * 10), 'aria-label': t('tr.position') })
  range.addEventListener('input', () => (a.currentTime = Number(range.value) / 10))
  const speed = el('button', { class: 'speed', title: t('speech.speed') }, `${a.playbackRate}×`)
  speed.addEventListener('click', () => {
    const next = SPEEDS[(SPEEDS.indexOf(a.playbackRate) + 1) % SPEEDS.length] ?? 1
    a.playbackRate = next
    speed.textContent = `${next}×`
  })
  return el(
    'div',
    { class: playing ? 'player playing' : 'player' },
    el('button', { class: 'pp', title: t('tr.playSpace'), 'aria-label': t('tr.play'), onclick: () => (a.paused ? void a.play() : a.pause()) }, icon(playing ? 'debug-pause' : 'play')),
    el('span', { class: 'ptime' }, `${clock(a.currentTime)} / ${clock(tr.duration)}`),
    range,
    speed,
  )
}

/** The utterance being heard gets a mark, and comes into view while playing. */
function mark(tr: Transcript, at: number, follow: boolean): void {
  let lo = 0
  let hi = tr.utterances.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if ((tr.utterances[mid]?.start ?? 0) <= at + 0.3) (found = mid), (lo = mid + 1)
    else hi = mid - 1
  }
  if (found === heard) return
  heard = found
  document.querySelector('.utt.now')?.classList.remove('now')
  const node = document.querySelector<HTMLElement>(`.utt[data-i="${found}"]`)
  node?.classList.add('now')
  if (follow && node && !node.contains(document.activeElement)) node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

// Space plays and pauses while a transcript is open and nothing is being typed.
window.addEventListener('keydown', event => {
  if (event.code !== 'Space' || !audio || !hooks.shown() || !tx.openId) return
  const target = event.target as HTMLElement
  if (target.isContentEditable || target.matches('input, textarea, select') || target.classList.contains('recording')) return
  event.preventDefault()
  if (audio.paused) void audio.play()
  else audio.pause()
})

// ---------------------------------------------------------------- following the engine

// The library and an unfinished transcript follow the engine's work.
window.setInterval(() => {
  const v = hooks.view()
  if (!v || !running(v) || !hooks.shown()) return
  if (!tx.openId) void loadRows()
  else if (tx.row && tx.row.status !== 'done') void loadTranscript()
}, 1500)

/** The page opened: the library is asked for at once. */
export function enterTranscripts(): void {
  post({ type: 'transcriptShown', id: tx.openId })
  if (tx.openId) void loadTranscript()
  else void loadRows()
}
