import { describe, expect, test } from 'vitest'

import { charOf } from './layoutfix'
import { LEXICONS, strokes, TABLES } from './layouts.fixture'
import { Typist, type KbdConfig, type KbdOut, type MouseEvent } from './typist'
import type { Press } from './winkbd'

const KBD_DEFAULTS: KbdConfig = {
  keys: {},
  layoutKeys: {},
  autoFix: false,
  fixTwoCaps: true,
  fixCapsLock: true,
  keepCaps: false,
  fixOnPause: false,
  fixSound: false,
  clickFile: '',
  switchSound: false,
  switchFiles: [],
  badge: false,
  badgeOnFocus: false,
  trayLayout: false,
  cycle: [],
  languages: [],
  apps: {},
  keepWords: [],
  learn: false,
  alwaysFix: [],
  myWords: [],
  tally: {},
  salt: 'test',
  quietFullScreen: true,
  words: {},
  tip: '',
}

const VK_BACK = 0x08
const VK_RETURN = 0x0d
const VK_PAUSE = 0x13
const VK_LSHIFT = 0xa0
const VK_LCONTROL = 0xa2
const VK_C = 0x43

/**
 * A text field in a window, typed into through the typist as Windows would:
 * a key the typist keeps never reaches the field; the keys it presses
 * itself do, and those it presses again for the person go through it anew.
 */
class Desk {
  text = ''
  layout = 'en'
  exe = 'notepad.exe'
  /** The window in front. */
  hwnd = 1n
  /** Caps Lock as Windows has it. */
  caps = false
  /** How many more times Windows names the layout the window had before its last switch (it answers late). */
  late = 0
  /** The window takes no layout switch; the kind of field that has the keyboard, empty when Windows does not say. */
  refuses = false
  field = 'Edit'
  /** Windows' own text cursor in front; the fields asked about, by number; the window with the keyboard inside the one in front. */
  caret: { x: number; y: number; h: number } | undefined
  places: number[] = []
  focus = 0n
  private before = 'en'
  sent: KbdOut[] = []
  /** The field typed in is a password; a program fills the screen. */
  password = false
  fullScreen = false
  gameOn = false
  clicks = 0
  /** The switch's sounds, by note. */
  chimes: number[] = []
  /** Keys Windows no longer holds though their letting go never reached the typist. */
  gone = new Set<number>()
  /** Alt or Win taps let go behind a key that types nothing. */
  masked: number[] = []
  /** Run a fix as soon as it is due, as the thread's loop does; false holds it, for keys typed meanwhile. */
  auto = true
  private due = false
  private asked = false
  private shift = false
  private time = 0
  readonly typist: Typist

  constructor(config: Partial<KbdConfig>) {
    this.typist = new Typist(
      {
        now: () => this.time,
        foreground: () => ({ hwnd: this.hwnd, tid: 1, pid: 1 }),
        layoutOf: () => {
          if (this.late > 0) {
            this.late--
            return this.before
          }
          return this.layout
        },
        focusClass: () => this.field,
        focusId: () => this.focus,
        layout: id => (TABLES[id] ? { lang: id, table: TABLES[id] } : undefined),
        installed: () => ['en', 'ru', 'uk'],
        exeOf: () => this.exe,
        elevated: () => false,
        ownExe: 'kryakl.exe',
        switchLayout: (_hwnd, id) => {
          if (!this.refuses) this.layout = id
        },
        press: keys => this.pressed(keys),
        later: () => {
          this.due = true
        },
        mask: vk => this.masked.push(vk),
        askField: () => {
          this.asked = true
        },
        askPlace: id => this.places.push(id),
        fullScreen: () => this.fullScreen,
        game: () => this.gameOn,
        click: () => {
          this.clicks++
        },
        chime: note => this.chimes.push(note),
        caretOf: () => this.caret,
        capsOf: () => this.caps,
        isDown: vk => !this.gone.has(vk),
        send: m => this.sent.push(m),
        doubleClickMs: 500,
      },
    )
    this.typist.configure({ ...KBD_DEFAULTS, cycle: ['en', 'ru'], ...config }, LEXICONS)
  }

  /** What the thread's loop does once the hook has answered: the answer about the field, then the fix. */
  flush(): void {
    if (this.asked) {
      this.asked = false
      this.typist.fieldIs(this.password)
    }
    if (!this.due) return
    this.due = false
    this.typist.typeFix()
  }

  /** The thread's clock, `ms` later. */
  tick(ms: number): void {
    this.time += ms
    this.typist.tick()
    if (this.auto) this.flush()
  }

  /** One half of a key press by the person. */
  event(vk: number, down: boolean): void {
    this.time += 30
    if (!this.typist.key(vk, 0, down)) this.apply(vk, down)
    if (this.auto) this.flush()
  }

  wait(ms: number): void {
    this.time += ms
  }

  /** The person switches the layout by other means (Win+Space); Windows names the old one `late` more times. */
  switchBySystem(layout: string, late: number): void {
    this.before = this.layout
    this.layout = layout
    this.late = late
  }

  tap(vk: number): void {
    this.event(vk, true)
    this.event(vk, false)
  }

  /** The keys that type `text` in layout `lang`, pressed whatever the window's layout is. */
  keys(text: string, lang = 'en'): void {
    for (const s of strokes(text, lang)) {
      if (s.shift) this.event(VK_LSHIFT, true)
      this.tap(s.vk)
      if (s.shift) this.event(VK_LSHIFT, false)
    }
  }

  mouse(event: MouseEvent, x: number): void {
    this.time += 30
    this.typist.mouse(event, x, 0, this.time)
  }

  /** The mouse at a point of the screen. */
  mouseAt(event: MouseEvent, x: number, y: number): void {
    this.time += 30
    this.typist.mouse(event, x, y, this.time)
  }

  /** Text selected by a drag between two points. */
  drag(from: [number, number], to: [number, number]): void {
    this.mouseAt('left-down', ...from)
    this.mouseAt('left-up', ...to)
  }

  private apply(vk: number, down: boolean): void {
    if (vk === VK_LSHIFT) this.shift = down
    if (!down) return
    if (vk === VK_BACK) this.text = this.text.slice(0, -1)
    else if (vk === VK_RETURN) this.text += '\n'
    else if (vk === 0x14) this.caps = !this.caps
    else this.text += charOf(TABLES[this.layout]!, vk, this.shift, this.caps) ?? ''
  }

  private pressed(keys: readonly Press[]): void {
    for (const key of keys) {
      if ('again' in key) {
        if (!this.typist.key(key.again.vk, key.again.scan, !key.again.up)) this.apply(key.again.vk, !key.again.up)
      } else if ('char' in key) this.text += key.char
      else if ('vk' in key) this.apply(key.vk, true)
    }
  }
}

describe('fixing as one types', () => {
  test('a word in the wrong layout is typed again in the right one, and the layout switched', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('ghbdtn vbh ')
    expect(desk.text).toBe('привет мир ')
    expect(desk.layout).toBe('ru')
  })

  test('Backspace right after a fix only erases, so the ending can be set right', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('ghbdtn ')
    desk.tap(VK_BACK)
    desk.tap(VK_BACK)
    expect(desk.text).toBe('приве')
    expect(desk.layout).toBe('ru')
    expect(desk.sent.find(m => m.type === 'keep')).toBeUndefined()
  })

  test('a word fixed by itself is told to the main process, as typed and as fixed, never from a password field', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('ghbdtn ')
    expect(desk.sent).toContainEqual({ type: 'autoFixed', word: 'ghbdtn', fixed: 'привет' })
    const secret = new Desk({ autoFix: true })
    secret.password = true
    secret.keys('ghbdtn ')
    expect(secret.sent.find(m => m.type === 'autoFixed')).toBeUndefined()
  })

  test('right words, and programs left out, are not touched', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('hello world. ')
    expect(desk.text).toBe('hello world. ')
    const code = new Desk({ autoFix: true, apps: { 'code.exe': { off: ['fix'], layout: '' } } })
    code.exe = 'code.exe'
    code.keys('ghbdtn ')
    expect(code.text).toBe('ghbdtn ')
  })

  test('a sign that ends the word is typed in the new layout too; Enter ends it as well', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('ghbdtn?')
    expect(desk.text).toBe('привет,')
    const enter = new Desk({ autoFix: true })
    enter.keys('ghbdtn')
    enter.tap(VK_RETURN)
    expect(enter.text).toBe('привет\n')
  })

  test('a short word goes with the word fixed after it; a common one stays (в some)', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('z rfr ')
    expect(desk.text).toBe('я как ')
    const ru = new Desk({ autoFix: true })
    ru.layout = 'ru'
    ru.keys('в ыщьу ', 'ru')
    expect(ru.text).toBe('в some ')
  })

  test('two capitals at the start and a word typed with Caps Lock left on are set right', () => {
    const two = new Desk({ autoFix: true })
    two.keys('HEllo IDs GHbdtn ')
    expect(two.text).toBe('Hello IDs Привет ')
    const caps = new Desk({ autoFix: true })
    caps.caps = true
    caps.keys('Ghbdtn ')
    expect(caps.text).toBe('Привет ')
    expect(caps.caps).toBe(false)
    const off = new Desk({ autoFix: true, fixTwoCaps: false })
    off.keys('HEllo ')
    expect(off.text).toBe('HEllo ')
  })

  test('Caps Lock left on: only a word of the lists is set right; sRGB typed with it on stays, and Caps Lock with it', () => {
    const term = new Desk({ autoFix: true })
    term.caps = true
    term.keys('Srgb Ios ')
    expect(term.text).toBe('sRGB iOS ')
    expect(term.caps).toBe(true)
    const word = new Desk({ autoFix: true })
    word.layout = 'ru'
    word.caps = true
    word.keys('Привет ', 'ru')
    expect(word.text).toBe('Привет ')
    expect(word.caps).toBe(false)
  })

  test('the fix key after a stray capital was set right brings the word back as typed, Caps Lock on again', () => {
    const desk = new Desk({ autoFix: true, keys: { fix: 'Pause' } })
    desk.layout = 'ru'
    desk.caps = true
    desk.keys('Привет ', 'ru')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('пРИВЕТ ')
    expect(desk.caps).toBe(true)
  })

  test('a word with a capital inside is fixed only into a word the person taught: ыКПИ → sRGB', () => {
    const taught = new Desk({ autoFix: true, myWords: [{ word: 'srgb', lang: 'en' }] })
    taught.layout = 'ru'
    taught.keys('sRGB ')
    expect(taught.text).toBe('sRGB ')
    const not = new Desk({ autoFix: true })
    not.layout = 'ru'
    not.keys('sRGB ')
    expect(not.text).toBe('ыКПИ ')
  })

  test('the first word after the person switched the layout is left as typed', () => {
    const desk = new Desk({ autoFix: true })
    desk.layout = 'ru'
    desk.keys('привет ', 'ru')
    desk.switchBySystem('en', 0)
    desk.keys('ghbdtn ghbdtn ')
    expect(desk.text).toBe('привет ghbdtn привет ')
  })

  test('nothing is fixed in a password field, nor while a program fills the screen', () => {
    const secret = new Desk({ autoFix: true })
    secret.password = true
    secret.keys('ghbdtn vbh ')
    expect(secret.text).toBe('ghbdtn vbh ')
    const game = new Desk({ autoFix: true, keys: { switch: 'LeftControl' } })
    game.fullScreen = true
    game.keys('ghbdtn ')
    game.tap(VK_LCONTROL)
    expect(game.text).toBe('ghbdtn ')
    expect(game.layout).toBe('en')
  })

  test('on a pause, a word that looks like none of its language is fixed; one that may become a word is not', () => {
    const desk = new Desk({ autoFix: true, fixOnPause: true, fixSound: true })
    desk.keys('ghbdtn')
    desk.tick(1100)
    expect(desk.text).toBe('привет')
    expect(desk.clicks).toBe(1)
    desk.keys(' мир ', 'ru')
    expect(desk.text).toBe('привет мир ')
    const half = new Desk({ autoFix: true, fixOnPause: true })
    half.keys('hel')
    half.tick(1100)
    expect(half.text).toBe('hel')
  })

  test('keys typed while a fix is on its way come after it', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('ghbdtn')
    desk.auto = false
    desk.keys(' d')
    desk.flush()
    expect(desk.text).toBe('привет в')
  })
})

describe('short words, apostrophes and three layouts, typed', () => {
  test("I Don't typed in the Russian layout: Ш Вщтэе → I Don't, with a space, Enter or on a pause", () => {
    const desk = new Desk({ autoFix: true })
    desk.layout = 'ru'
    desk.keys("I Don't ")
    expect(desk.text).toBe("I Don't ")
    expect(desk.layout).toBe('en')
    const enter = new Desk({ autoFix: true })
    enter.layout = 'ru'
    enter.keys("I Don't")
    enter.tap(VK_RETURN)
    expect(enter.text).toBe("I Don't\n")
    const pause = new Desk({ autoFix: true, fixOnPause: true })
    pause.layout = 'ru'
    pause.keys("Don't")
    pause.tick(1100)
    expect(pause.text).toBe("Don't")
  })

  test("contractions and signs after them: Вщтэе! → Don't!, руддщю → hello., руддщб → hello,", () => {
    for (const text of ["Don't! ", "it's ", "I'm ", 'hello. ', 'hello, ', 'hello?']) {
      const desk = new Desk({ autoFix: true })
      desk.layout = 'ru'
      desk.keys(text)
      expect(desk.text, text).toBe(text)
    }
  })

  test("Ukrainian with an apostrophe typed in English: g`znm → п'ять", () => {
    const desk = new Desk({ autoFix: true, cycle: ['en', 'uk'] })
    desk.keys('g`znm ')
    expect(desk.text).toBe("п'ять ")
    expect(desk.layout).toBe('uk')
  })

  test('a letter goes with the word fixed after it when it was meant there: Ф еру → a the; в и еру → в и the', () => {
    const a = new Desk({ autoFix: true })
    a.layout = 'ru'
    a.keys('a the ')
    expect(a.text).toBe('a the ')
    const ru = new Desk({ autoFix: true })
    ru.layout = 'ru'
    ru.keys('в и ', 'ru')
    ru.keys('the ')
    expect(ru.text).toBe('в и the ')
  })

  test("a sign key alone goes along when it is a word there: z , cltkfk → я б сделал; ' wt → є це", () => {
    const ru = new Desk({ autoFix: true })
    ru.keys('z , cltkfk ')
    expect(ru.text).toBe('я б сделал ')
    const uk = new Desk({ autoFix: true, cycle: ['en', 'uk'] })
    uk.keys("' wt ")
    expect(uk.text).toBe('є це ')
  })

  test('a letter alone stays as typed until a word after it is fixed: z, then Enter', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('z')
    desk.tap(VK_RETURN)
    expect(desk.text).toBe('z\n')
  })

  test('the fix key on one letter goes round the layouts: z → я → z; s → ы → і → s', () => {
    const two = new Desk({ keys: { fix: 'Pause' } })
    two.keys('z')
    two.tap(VK_PAUSE)
    expect(two.text).toBe('я')
    two.tap(VK_PAUSE)
    expect(two.text).toBe('z')
    const three = new Desk({ keys: { fix: 'Pause' }, cycle: ['en', 'ru', 'uk'] })
    three.keys('s')
    const seen: string[] = []
    for (let i = 0; i < 3; i++) {
      three.tap(VK_PAUSE)
      seen.push(three.text)
    }
    expect(seen).toEqual(['ы', 'і', 's'])
  })

  test('a letter erased inside the word: ghbdtm, Backspace, n → привет', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('ghbdtm')
    desk.tap(VK_BACK)
    desk.keys('n ')
    expect(desk.text).toBe('привет ')
  })

  test('mail typed right stays', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('user@mail.ru ')
    expect(desk.text).toBe('user@mail.ru ')
  })

  test('Ukrainian with Caps Lock left on or two capitals: пРИВІТ, ПРивіт → Привіт', () => {
    const caps = new Desk({ autoFix: true, cycle: ['en', 'uk'] })
    caps.layout = 'uk'
    caps.caps = true
    caps.keys('Привіт ', 'uk')
    expect(caps.text).toBe('Привіт ')
    expect(caps.caps).toBe(false)
    const two = new Desk({ autoFix: true, cycle: ['en', 'uk'] })
    two.layout = 'uk'
    two.keys('ПРивіт ', 'uk')
    expect(two.text).toBe('Привіт ')
  })

  test("with three layouts, a word Russian and Ukrainian share goes into the person's own: yf → на", () => {
    const ru = new Desk({ autoFix: true, cycle: ['en', 'ru', 'uk'], languages: ['ru', 'en'] })
    ru.keys('yf ')
    expect([ru.text, ru.layout]).toEqual(['на ', 'ru'])
    const uk = new Desk({ autoFix: true, cycle: ['en', 'ru', 'uk'], languages: ['uk', 'en'] })
    uk.keys('yf ')
    expect([uk.text, uk.layout]).toEqual(['на ', 'uk'])
    const only = new Desk({ autoFix: true, cycle: ['en', 'ru', 'uk'], languages: ['ru', 'en'] })
    only.keys('ghbdsn ')
    expect([only.text, only.layout]).toEqual(['привіт ', 'uk'])
  })

  test('two capitals stay as typed: NB; the fix key takes them', () => {
    const desk = new Desk({ autoFix: true, keys: { fix: 'Pause' }, cycle: ['en', 'ru', 'uk'], languages: ['uk', 'en'] })
    desk.keys('NB ')
    expect(desk.text).toBe('NB ')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('ТИ ')
  })
})

describe('the fix key', () => {
  test('of three words typed wrong, it converts all three, with the space after them', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('ghbdtn vbh lheu ')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('привет мир друг ')
    expect(desk.layout).toBe('ru')
  })

  test('a word right as typed before them stays: hello vbh → hello мир', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('hello vbh')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('hello мир')
  })

  test('it never reaches back over the place the person switched the layout', () => {
    const desk = new Desk({ keys: { fix: 'Pause', switch: 'LeftControl' } })
    desk.keys('ghbdtn ')
    desk.tap(VK_LCONTROL)
    desk.tap(VK_LCONTROL)
    desk.keys('vbh')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('ghbdtn мир')
  })

  test('short words go with the word after them: z rfr → я как, vs ltkftv → мы делаем', () => {
    const one = new Desk({ keys: { fix: 'Pause' } })
    one.keys('z rfr')
    one.tap(VK_PAUSE)
    expect(one.text).toBe('я как')
    const two = new Desk({ keys: { fix: 'Pause' } })
    two.keys('vs ltkftv')
    two.tap(VK_PAUSE)
    expect(two.text).toBe('мы делаем')
  })

  test('with no layouts chosen, the keys go through those in the languages the person uses', () => {
    expect(new Desk({ cycle: [], languages: ['ru', 'en'] }).typist.cycle()).toEqual(['en', 'ru'])
    // One language's layout alone is no cycle: all of Windows' then.
    expect(new Desk({ cycle: [], languages: ['ru'] }).typist.cycle()).toEqual(['en', 'ru', 'uk'])
    expect(new Desk({ cycle: ['uk', 'en'], languages: ['ru', 'en'] }).typist.cycle()).toEqual(['uk', 'en'])
  })

  test('again goes on round the cycle, back to the word as typed', () => {
    const desk = new Desk({ keys: { fix: 'Pause' }, cycle: ['en', 'ru', 'uk'] })
    desk.keys('I said lheu')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('I said друг')
    expect(desk.layout).toBe('ru')
    desk.tap(VK_PAUSE)
    expect(desk.layout).toBe('uk')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('I said lheu')
    expect(desk.layout).toBe('en')
  })

  test('it takes the layout that makes a word, not the next one', () => {
    const desk = new Desk({ keys: { fix: 'Pause' }, cycle: ['en', 'ru', 'uk'] })
    desk.keys('ghbdsn')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('привіт')
    expect(desk.layout).toBe('uk')
  })

  test('no word in any layout: the next layout of the cycle', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('hello')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('руддщ')
    expect(desk.layout).toBe('ru')
  })

  test('a word with digits, or a kept word, is converted all the same when asked', () => {
    const digits = new Desk({ keys: { fix: 'Pause' } })
    digits.keys('ghbdtn1')
    digits.tap(VK_PAUSE)
    expect(digits.text).toBe('привет1')
    const kept = new Desk({ keys: { fix: 'Pause' }, keepWords: ['ghbdtn'] })
    kept.keys('ghbdtn')
    kept.tap(VK_PAUSE)
    expect(kept.text).toBe('привет')
  })

  test('a click starts over; a selection goes to the main process', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('ghbdtn')
    desk.mouse('left-down', 0)
    desk.mouse('left-up', 0)
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('ghbdtn')
    desk.mouse('left-down', 0)
    desk.mouse('left-up', 80)
    desk.tap(VK_PAUSE)
    expect(desk.sent).toContainEqual({ type: 'selection', cycle: ['en', 'ru'], layout: 'en', again: false })
  })

  test('words typed, then selected with Shift and an arrow: the selection goes to the main process, nothing is retyped', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('ghbdtn vbh')
    desk.event(VK_LSHIFT, true)
    desk.tap(0x25)
    desk.event(VK_LSHIFT, false)
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('ghbdtn vbh')
    expect(desk.sent).toContainEqual({ type: 'selection', cycle: ['en', 'ru'], layout: 'en', again: false })
  })

  test('a selection made with Ctrl+Shift and an arrow, or the fix key pressed with Shift still down, goes to the main process', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('ghbdtn vbh')
    desk.event(VK_LCONTROL, true)
    desk.event(VK_LSHIFT, true)
    desk.tap(0x25)
    desk.event(VK_LSHIFT, false)
    desk.event(VK_LCONTROL, false)
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('ghbdtn vbh')
    expect(desk.sent.filter(m => m.type === 'selection')).toHaveLength(1)
    const held = new Desk({ keys: { fix: 'Pause' } })
    held.keys('ghbdtn')
    held.event(VK_LSHIFT, true)
    held.tap(0x24)
    held.tap(VK_PAUSE)
    held.event(VK_LSHIFT, false)
    expect(held.sent.filter(m => m.type === 'selection')).toHaveLength(1)
  })

  test('pressed again while the selection is converted, the fix key goes on with that text once it is done', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    const asked = () => desk.sent.filter(m => m.type === 'selection')
    desk.mouse('left-down', 0)
    desk.mouse('left-up', 80)
    desk.tap(VK_PAUSE)
    desk.tap(VK_PAUSE)
    expect(asked()).toHaveLength(1)
    desk.typist.converted(true)
    expect(asked()).toHaveLength(2)
    expect(asked()[1]).toMatchObject({ again: true })
    desk.typist.converted(true)
    expect(asked()).toHaveLength(2)
    desk.tap(VK_PAUSE)
    expect(asked()).toHaveLength(3)
    expect(asked()[2]).toMatchObject({ again: true })
    // Not done: a press made meanwhile is dropped, and so is the next.
    desk.tap(VK_PAUSE)
    desk.typist.converted(false)
    desk.tap(VK_PAUSE)
    expect(asked()).toHaveLength(3)
  })

  test('the text just converted is gone on with until anything is typed or clicked', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    const asked = () => desk.sent.filter(m => m.type === 'selection')
    desk.mouse('left-down', 0)
    desk.mouse('left-up', 80)
    desk.tap(VK_PAUSE)
    desk.typist.converted(true)
    desk.mouse('left-down', 200)
    desk.mouse('left-up', 200)
    desk.tap(VK_PAUSE)
    expect(asked()).toHaveLength(1)
    desk.mouse('left-down', 0)
    desk.mouse('left-up', 80)
    desk.tap(VK_PAUSE)
    desk.typist.converted(true)
    desk.keys('a')
    desk.tap(VK_PAUSE)
    expect(asked()).toHaveLength(2)
    expect(asked().every(m => m.type === 'selection' && !m.again)).toBe(true)
  })

  test('right after a fix by itself, it takes the fix back', () => {
    const desk = new Desk({ autoFix: true, keys: { fix: 'Pause' } })
    desk.keys('ghbdtn ')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('ghbdtn ')
  })

  test('signs alone go into the next layout that reads them otherwise: &&&& → ????, again → &&&&', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('&&&&')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('????')
    expect(desk.layout).toBe('ru')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('&&&&')
    expect(desk.layout).toBe('en')
  })

  test('signs after a word go alone, spaces after them too: hello &&&& → hello ????', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('hello &&&& ')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('hello ???? ')
  })

  test('signs a word touches go with the word: ghbdtn& → привет?', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('ghbdtn&')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('привет?')
  })

  test('a layout that reads the signs alike is passed: ???? typed in Russian goes into English, not Ukrainian', () => {
    const desk = new Desk({ keys: { fix: 'Pause' }, cycle: ['en', 'ru', 'uk'] })
    desk.layout = 'ru'
    desk.keys('????', 'ru')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('&&&&')
    expect(desk.layout).toBe('en')
  })

  test('signs every layout reads alike stay: !!!!', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('!!!!')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('!!!!')
    expect(desk.layout).toBe('en')
  })
})

describe('learning from the person\'s typing', () => {
  test('a word fixed by the fix key, typing going on, is reported', () => {
    const desk = new Desk({ learn: true, keys: { fix: 'Pause' } })
    desk.keys('lheu')
    desk.tap(VK_PAUSE)
    desk.keys(' и', 'ru')
    expect(desk.sent).toContainEqual({ type: 'fixedByHand', word: 'lheu', lang: 'ru' })
  })

  test('a word erased and typed again with the same keys in another layout is a fix by hand', () => {
    const desk = new Desk({ learn: true, autoFix: true })
    desk.keys('vs ')
    for (let i = 0; i < 3; i++) desk.tap(VK_BACK)
    desk.switchBySystem('ru', 0)
    desk.keys('мы ', 'ru')
    expect(desk.sent).toContainEqual({ type: 'fixedByHand', word: 'vs', lang: 'ru' })
  })

  test('a word of the person\'s, typed right three times, is learned, and fixed into after', () => {
    const desk = new Desk({ learn: true, autoFix: true })
    desk.keys('altype altype altype x ')
    const tallies = desk.sent.filter(m => m.type === 'tally')
    expect(tallies.map(m => m.type === 'tally' && m.count)).toEqual([1, 2, 3])
    expect(tallies.at(-1)).toMatchObject({ word: { word: 'altype', lang: 'en' } })
    // The first word after the person switched is theirs as typed; the next one is fixed.
    desk.switchBySystem('ru', 0)
    desk.keys('привет фдензу ', 'ru')
    expect(desk.text).toBe('altype altype altype x привет altype ')
  })

  test('nothing is learned in a password field', () => {
    const desk = new Desk({ learn: true, autoFix: true })
    desk.password = true
    desk.keys('altype altype altype x ')
    expect(desk.sent.find(m => m.type === 'tally' && m.word)).toBeUndefined()
  })

  test('a field that does not answer in time teaches nothing, and a word is still fixed there', () => {
    const desk = new Desk({ learn: true, autoFix: true })
    desk.auto = false
    for (let i = 0; i < 3; i++) {
      desk.keys('qzxvbkt ')
      desk.tick(400)
    }
    expect(desk.sent.find(m => m.type === 'tally' && m.word)).toBeUndefined()
    desk.keys('ghbdtn ')
    desk.tick(400)
    // The fix is typed after the wait, the field never having answered.
    desk.typist.typeFix()
    expect(desk.text).toBe('qzxvbkt qzxvbkt qzxvbkt привет ')
  })

  test('a field that says it cannot tell teaches nothing', () => {
    const desk = new Desk({ learn: true, autoFix: true })
    desk.auto = false
    desk.keys('altype altype altype x ')
    desk.typist.fieldIs('unknown')
    expect(desk.sent.find(m => m.type === 'tally' && m.word)).toBeUndefined()
  })

  test.each(['windowsterminal.exe', 'conhost.exe', 'keepass.exe'])('nothing is learned in %s, a terminal or a password manager; fixing goes on', exe => {
    const desk = new Desk({ learn: true, autoFix: true })
    desk.exe = exe
    desk.keys('altype altype altype x ghbdtn ')
    expect(desk.sent.filter(m => m.type === 'tally')).toEqual([])
    expect(desk.text).toBe('altype altype altype x привет ')
  })

  test('the fix key on a word typed right teaches nothing: it would make no word of a word', () => {
    const desk = new Desk({ learn: true, keys: { fix: 'Pause' } })
    desk.layout = 'ru'
    desk.keys('привет', 'ru')
    desk.tap(VK_PAUSE)
    desk.keys(' x')
    expect(desk.text).toBe('ghbdtn x')
    expect(desk.sent.find(m => m.type === 'fixedByHand')).toBeUndefined()
    expect(desk.sent).toContainEqual({ type: 'notLearned', why: 'noWord' })
  })

  test('a learned fix that makes no word of a word is forgotten, and the word typed stays', () => {
    const desk = new Desk({ autoFix: true, learn: true, alwaysFix: [{ word: 'привет', lang: 'en' }, { word: 'ghbdtn', lang: 'ru' }] })
    expect(desk.sent).toContainEqual({ type: 'unlearn', word: 'привет' })
    expect(desk.sent).not.toContainEqual({ type: 'unlearn', word: 'ghbdtn' })
    desk.layout = 'ru'
    desk.keys('привет ', 'ru')
    expect(desk.text).toBe('привет ')
  })

  test('a fix by hand in a field that would not say is not learned, and says so', () => {
    const desk = new Desk({ learn: true, keys: { fix: 'Pause' } })
    desk.auto = false
    desk.keys('lheu')
    desk.tap(VK_PAUSE)
    desk.typist.typeFix()
    desk.keys(' и', 'ru')
    desk.typist.fieldIs('unknown')
    expect(desk.sent.find(m => m.type === 'fixedByHand')).toBeUndefined()
    expect(desk.sent).toContainEqual({ type: 'notLearned', why: 'field' })
  })

  test('a word learned to fix always is fixed even when it is a word as typed', () => {
    const desk = new Desk({ autoFix: true, alwaysFix: [{ word: 'vs', lang: 'ru' }] })
    desk.keys('vs ')
    expect(desk.text).toBe('мы ')
  })
})

describe('the switch key', () => {
  test('a layout\'s own key goes to that layout, again or not', () => {
    const desk = new Desk({ layoutKeys: { en: 'LeftControl', ru: 'RightControl' } })
    desk.tap(0xa3)
    expect(desk.layout).toBe('ru')
    desk.wait(600)
    desk.tap(0xa3)
    expect(desk.layout).toBe('ru')
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('en')
  })

  test('a number-pad key let go with Shift down comes up as an arrow: it is not held for good, and the switch key goes on working', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl' } })
    // Pad 4 goes down as itself; Shift pressed, Windows names its letting go Left (and lets Shift go and presses it again around it).
    desk.event(0x64, true)
    desk.event(VK_LSHIFT, true)
    desk.event(VK_LSHIFT, false)
    desk.event(0x25, false)
    desk.event(VK_LSHIFT, true)
    desk.event(VK_LSHIFT, false)
    desk.gone.add(0x64)
    desk.wait(1000)
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('ru')
    desk.wait(1000)
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('en')
    expect(desk.sent.filter(m => m.type === 'keyLost')).toEqual([{ type: 'keyLost', kind: 'number pad' }])
  })

  test('keys let go on the lock screen, where the hook sees nothing, are not held after it', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl' } })
    desk.event(0x5b, true)
    desk.event(0x4c, true)
    desk.gone.add(0x5b).add(0x4c)
    desk.wait(5000)
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('ru')
    expect(desk.sent.filter(m => m.type === 'keyLost').map(m => (m.type === 'keyLost' ? m.kind : ''))).toEqual(['modifier', 'other'])
  })

  test('a key really held still keeps a modifier from being a tap', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl' } })
    desk.event(0x64, true)
    desk.tap(VK_LCONTROL)
    desk.event(0x64, false)
    expect(desk.layout).toBe('en')
    expect(desk.sent.filter(m => m.type === 'keyLost')).toEqual([])
  })

  test('the key of a hotkey, kept from Windows, stays held while it is down: held longer, it acts once', () => {
    const desk = new Desk({ keys: { dictate: 'Shift+CapsLock' } })
    const dictated = () => desk.sent.filter(m => m.type === 'hotkey').length
    // Windows never held Caps Lock: Kryakl kept it.
    desk.gone.add(0x14)
    desk.event(VK_LSHIFT, true)
    desk.event(0x14, true)
    desk.event(VK_LCONTROL, true)
    desk.event(VK_LCONTROL, false)
    desk.event(0x14, true)
    desk.event(0x14, true)
    desk.event(0x14, false)
    desk.event(VK_LSHIFT, false)
    expect(dictated()).toBe(1)
    expect(desk.sent.filter(m => m.type === 'keyLost')).toEqual([])
  })

  test('a switch the window never took is said once, and the next press starts from the layout it really has', () => {
    const desk = new Desk({ keys: { switch: 'Pause' } })
    const missed = () => desk.sent.filter(m => m.type === 'switchMissed')
    desk.refuses = true
    desk.tap(VK_PAUSE)
    desk.tick(150)
    expect(missed()).toEqual([])
    desk.tick(400)
    expect(missed()).toEqual([{ type: 'switchMissed', exe: 'notepad.exe', field: 'Edit' }])
    desk.tap(VK_PAUSE)
    desk.tick(600)
    expect(missed()).toHaveLength(1)
    desk.refuses = false
    desk.tap(VK_PAUSE)
    expect(desk.layout).toBe('ru')
  })

  test('a window that names its new layout late did take the switch', () => {
    const desk = new Desk({ keys: { switch: 'Pause' } })
    desk.tap(VK_PAUSE)
    desk.late = 2
    desk.tick(150)
    desk.tick(150)
    desk.tick(150)
    desk.tick(400)
    expect(desk.sent.filter(m => m.type === 'switchMissed')).toEqual([])
  })

  test('nothing is concluded where the field is not named, as in a console, or once another window is in front', () => {
    const consoleWindow = new Desk({ keys: { switch: 'Pause' } })
    consoleWindow.refuses = true
    consoleWindow.field = ''
    consoleWindow.tap(VK_PAUSE)
    consoleWindow.tick(600)
    expect(consoleWindow.sent.filter(m => m.type === 'switchMissed')).toEqual([])
    // Still believed to be Russian, so the next press goes back to English.
    consoleWindow.refuses = false
    consoleWindow.tap(VK_PAUSE)
    expect(consoleWindow.layout).toBe('en')

    const left = new Desk({ keys: { switch: 'Pause' } })
    left.refuses = true
    left.tap(VK_PAUSE)
    left.hwnd = 2n
    left.tick(600)
    expect(left.sent.filter(m => m.type === 'switchMissed')).toEqual([])
  })

  test('a program with a layout of its own gets it when it comes in front; one left out of switching ignores the key', () => {
    const desk = new Desk({ keys: { switch: 'Pause' }, apps: { 'code.exe': { off: ['switch'], layout: 'en' } } })
    desk.layout = 'ru'
    desk.exe = 'code.exe'
    desk.tick(150)
    expect(desk.layout).toBe('en')
    desk.tap(VK_PAUSE)
    expect(desk.layout).toBe('en')
  })

  test('Ctrl tapped alone switches; Ctrl with a key or the wheel does not', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl' } })
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('ru')
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('en')
    desk.event(VK_LCONTROL, true)
    desk.tap(VK_C)
    desk.event(VK_LCONTROL, false)
    expect(desk.layout).toBe('en')
    desk.event(VK_LCONTROL, true)
    desk.mouse('wheel', 0)
    desk.event(VK_LCONTROL, false)
    expect(desk.layout).toBe('en')
  })

  test('a key alone, as Caps Lock, is kept from the program', () => {
    const desk = new Desk({ keys: { switch: 'CapsLock' } })
    desk.tap(0x14)
    expect(desk.layout).toBe('ru')
  })

  test('a switch sounds in the layout\'s note: English\'s, then lower in the cycle\'s order; off, it is silent', () => {
    const desk = new Desk({ switchSound: true, cycle: ['en', 'ru', 'uk'], layoutKeys: { en: 'LeftControl', ru: 'RightControl', uk: 'Pause' } })
    desk.tick(150)
    desk.tap(0xa3)
    desk.tick(150)
    desk.wait(600)
    desk.tap(VK_PAUSE)
    desk.tick(150)
    desk.wait(600)
    desk.tap(VK_LCONTROL)
    desk.tick(150)
    expect(desk.chimes).toEqual([1, 2, 0])
    const quiet = new Desk({ keys: { switch: 'LeftControl' } })
    quiet.tap(VK_LCONTROL)
    expect(quiet.layout).toBe('ru')
    expect(quiet.chimes).toEqual([])
  })

  test('Windows\' own switch sounds too; a word fixed by itself and another window in front do not', () => {
    const desk = new Desk({ autoFix: true, switchSound: true })
    desk.tick(150)
    desk.switchBySystem('ru', 0)
    desk.tick(150)
    desk.switchBySystem('en', 0)
    desk.tick(150)
    expect(desk.chimes).toEqual([1, 0])
    desk.keys('ghbdtn ')
    desk.tick(150)
    expect(desk.text).toBe('привет ')
    desk.hwnd = 2n
    desk.layout = 'en'
    desk.tick(150)
    expect(desk.chimes).toEqual([1, 0])
  })
})

describe('keys of the main process', () => {
  test('Ctrl tapped twice translates the selection; the first tap\'s layout switch is taken back', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl', select: 'LeftControl*2' } })
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('ru')
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('en')
    expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'select' })
  })

  test('two taps far apart are two switches', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl', select: 'LeftControl*2' } })
    desk.tap(VK_LCONTROL)
    desk.wait(600)
    desk.tap(VK_LCONTROL)
    expect(desk.layout).toBe('en')
    expect(desk.sent.filter(m => m.type === 'hotkey')).toEqual([])
  })

  test('a side button of the mouse, with or without a modifier, is kept from the program', () => {
    const desk = new Desk({ keys: { text: 'MouseForward', snip: 'Control+MouseBack' } })
    expect(desk.typist.mouse('x-down', 0, 0, 0, 2)).toBe(true)
    expect(desk.typist.mouse('x-up', 0, 0, 0, 2)).toBe(true)
    expect(desk.typist.mouse('x-down', 0, 0, 0, 1)).toBe(false)
    desk.event(VK_LCONTROL, true)
    expect(desk.typist.mouse('x-down', 0, 0, 0, 1)).toBe(true)
    desk.event(VK_LCONTROL, false)
    expect(desk.sent.filter(m => m.type === 'hotkey')).toEqual([
      { type: 'hotkey', action: 'text' },
      { type: 'hotkey', action: 'snip' },
    ])
  })
})

test('Shift tapped twice is the translate key', () => {
  const desk = new Desk({ keys: { translate: 'LeftShift*2' } })
  desk.tap(0xa0)
  desk.tap(0xa0)
  expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'translate' })
  // Shift held for a capital is no tap.
  const typing = new Desk({ keys: { translate: 'LeftShift*2' } })
  typing.keys('Hello World')
  expect(typing.sent.filter(m => m.type === 'hotkey')).toEqual([])
})

test('Alt tapped twice is the translate key, with a mask key from another program between the taps', () => {
  const desk = new Desk({ keys: { translate: 'LeftAlt*2' } })
  desk.tap(0xa4)
  // EveryLang, PowerToys or AutoHotkey press 0xE8 or 0xFF as Alt is let go, so no menu opens.
  desk.typist.key(0xe8, 0, true, false, true)
  desk.typist.key(0xe8, 0, false, false, true)
  desk.tap(0xa4)
  expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'translate' })
})

test('an Alt or Win tap that is a key of Kryakl\'s is let go behind a key that types nothing, so no menu takes the focus', () => {
  const desk = new Desk({ keys: { check: 'LeftAlt*2', snip: 'RightSuper' } })
  // Both taps of the double: the first cannot know a second comes.
  expect(desk.typist.key(0xa4, 0, true)).toBe(false)
  expect(desk.typist.key(0xa4, 0, false)).toBe(true)
  desk.tap(0xa4)
  expect(desk.masked).toEqual([0xa4, 0xa4])
  expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'check' })
  desk.tap(0x5c)
  expect(desk.masked).toEqual([0xa4, 0xa4, 0x5c])
  // Alt as a modifier, Right Alt that is no key, and Ctrl taps are left alone.
  desk.event(0xa4, true)
  desk.tap(0x46)
  desk.event(0xa4, false)
  desk.tap(0xa5)
  const ctrl = new Desk({ keys: { translate: 'LeftControl*2' } })
  ctrl.tap(VK_LCONTROL)
  ctrl.tap(VK_LCONTROL)
  expect([desk.masked.length, ctrl.masked]).toEqual([3, []])
  // A program left out of Kryakl's keys keeps its menu.
  const off = new Desk({ keys: { check: 'LeftAlt*2' }, apps: { 'notepad.exe': { off: ['keys'], layout: '' } } })
  off.tap(0xa4)
  expect(off.masked).toEqual([])
})

test('Right Alt tapped twice works in a layout with AltGr, which sends a made-up Left Ctrl with it', () => {
  const desk = new Desk({ keys: { check: 'RightAlt*2' } })
  for (let i = 0; i < 2; i++) {
    desk.typist.key(VK_LCONTROL, 0x21d, true)
    desk.typist.key(0xa5, 0x38, true)
    desk.typist.key(VK_LCONTROL, 0x21d, false)
    desk.typist.key(0xa5, 0x38, false)
  }
  expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'check' })
  // The real Left Ctrl with Right Alt is still a chord, no tap.
  const real = new Desk({ keys: { check: 'RightAlt*2' } })
  for (let i = 0; i < 2; i++) {
    real.typist.key(VK_LCONTROL, 0x1d, true)
    real.typist.key(0xa5, 0x38, true)
    real.typist.key(0xa5, 0x38, false)
    real.typist.key(VK_LCONTROL, 0x1d, false)
  }
  expect(real.sent.filter(m => m.type === 'hotkey')).toEqual([])
})

test('another program\'s keys between two taps (a switcher answering a Ctrl tap) do not break the double', () => {
  const desk = new Desk({ keys: { switch: 'LeftControl', translate: 'LeftControl*2' } })
  desk.tap(VK_LCONTROL)
  // EveryLang switching the layout its own way: Alt+Shift pressed and let go by the program.
  for (const [vk, down] of [[0xa4, true], [0xa0, true], [0xa0, false], [0xa4, false]] as const) desk.typist.key(vk, 0, down, false, true)
  desk.tap(VK_LCONTROL)
  expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'translate' })
  expect(desk.layout).toBe('en')
})

describe('keys bound that Windows would take: Ctrl+Esc, Shift+Caps Lock', () => {
  test('Ctrl+Esc bound is the main process\'s and kept from Windows, so Start does not open; Esc alone is left alone', () => {
    const desk = new Desk({ keys: { translate: 'Control+Escape' } })
    desk.event(VK_LCONTROL, true)
    expect(desk.typist.key(0x1b, 0, true)).toBe(true)
    expect(desk.typist.key(0x1b, 0, false)).toBe(true)
    desk.event(VK_LCONTROL, false)
    expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'translate' })
    expect(desk.typist.key(0x1b, 0, true)).toBe(false)
    expect(desk.typist.key(0x1b, 0, false)).toBe(false)
  })

  test('Shift+Caps Lock bound is kept from Windows: Caps Lock does not turn', () => {
    const desk = new Desk({ keys: { check: 'Shift+CapsLock' } })
    desk.event(VK_LSHIFT, true)
    desk.tap(0x14)
    desk.event(VK_LSHIFT, false)
    expect(desk.caps).toBe(false)
    expect(desk.sent).toContainEqual({ type: 'hotkey', action: 'check' })
    // Caps Lock alone still turns.
    desk.tap(0x14)
    expect(desk.caps).toBe(true)
  })

  test('Ctrl+C twice is no key of the thread: Ctrl+C goes on copying', () => {
    const desk = new Desk({ keys: { select: 'Control+C*2' } })
    for (let i = 0; i < 2; i++) {
      desk.event(VK_LCONTROL, true)
      expect(desk.typist.key(VK_C, 0, true)).toBe(false)
      expect(desk.typist.key(VK_C, 0, false)).toBe(false)
      desk.event(VK_LCONTROL, false)
    }
    expect(desk.sent.filter(m => m.type === 'hotkey')).toEqual([])
  })
})

describe('a key field waiting for a key', () => {
  const recorded = (desk: Desk) => desk.sent.flatMap(m => (m.type === 'recorded' ? [`${m.down ? '+' : '-'}${m.code}`] : []))

  test('in its window, every key goes to it and to nothing else: Ctrl+Esc, Shift+Caps Lock, Win', () => {
    const desk = new Desk({ keys: { switch: 'LeftControl' } })
    desk.hwnd = 7n
    desk.typist.record(true, 7n)
    desk.event(VK_LCONTROL, true)
    desk.tap(0x1b)
    desk.event(VK_LCONTROL, false)
    desk.event(VK_LSHIFT, true)
    desk.tap(0x14)
    desk.event(VK_LSHIFT, false)
    desk.tap(0x5b)
    expect(recorded(desk)).toEqual(['+ControlLeft', '+Escape', '-Escape', '-ControlLeft', '+ShiftLeft', '+CapsLock', '-CapsLock', '-ShiftLeft', '+MetaLeft', '-MetaLeft'])
    // Nothing reached the window: no Caps Lock, no switch on the Ctrl tap, no masked Win.
    expect([desk.caps, desk.layout, desk.masked, desk.text]).toEqual([false, 'en', [], ''])
  })

  test('a key held down repeats once to the field', () => {
    const desk = new Desk({})
    desk.typist.record(true, desk.hwnd)
    desk.event(0x41, true)
    desk.event(0x41, true)
    desk.event(0x41, false)
    expect(recorded(desk)).toEqual(['+KeyA', '-KeyA'])
  })

  test('another window in front, or the field done, the keys are Windows\' again', () => {
    const desk = new Desk({})
    desk.typist.record(true, 9n)
    desk.keys('a')
    expect([recorded(desk), desk.text]).toEqual([[], 'a'])
    desk.hwnd = 9n
    desk.typist.record(false)
    desk.keys('b')
    expect([recorded(desk), desk.text]).toEqual([[], 'ab'])
  })

  test('a key pressed while it waits is kept when let go after; one held from before goes up as usual', () => {
    const desk = new Desk({})
    desk.event(VK_LSHIFT, true)
    desk.typist.record(true, desk.hwnd)
    expect(desk.typist.key(VK_LSHIFT, 0, false)).toBe(false)
    expect(desk.typist.key(VK_LCONTROL, 0, true)).toBe(true)
    desk.typist.record(false)
    expect(desk.typist.key(VK_LCONTROL, 0, false)).toBe(true)
    expect(recorded(desk)).toEqual(['+ControlLeft', '-ControlLeft'])
  })

  test('it waits 20 s at most', () => {
    const desk = new Desk({})
    desk.typist.record(true, desk.hwnd)
    desk.wait(20_001)
    desk.keys('a')
    expect([recorded(desk), desk.text]).toEqual([[], 'a'])
  })
})

describe('the menu on one key', () => {
  const VK_G = 0x47
  const VK_CAPS = 0x14
  const VK_ESC = 0x1b
  const VK_DOWN = 0x28
  const taken = (desk: Desk) => desk.sent.flatMap(m => (m.type === 'menuKey' ? [m.code] : []))
  const closed = (desk: Desk) => desk.sent.filter(m => m.type === 'menuClosed').length
  const hotkeys = (desk: Desk) => desk.sent.filter(m => m.type === 'hotkey' && m.action === 'menu').length

  test('a listed letter is the menu\'s, by its physical key in any layout, its release too', () => {
    const desk = new Desk({})
    desk.layout = 'ru'
    desk.typist.menu(true, ['KeyG'])
    expect(desk.typist.key(VK_G, 0, true)).toBe(true)
    expect(desk.typist.key(VK_G, 0, true)).toBe(true)
    expect(desk.typist.key(VK_G, 0, false)).toBe(true)
    expect([taken(desk), desk.text, closed(desk)]).toEqual([['KeyG'], '', 0])
  })

  test('with Shift it is still the letter; a modifier alone leaves the menu open', () => {
    const desk = new Desk({})
    desk.typist.menu(true, ['KeyG'])
    desk.event(VK_LSHIFT, true)
    desk.tap(VK_G)
    desk.event(VK_LSHIFT, false)
    expect([taken(desk), desk.text, closed(desk)]).toEqual([['KeyG'], '', 0])
  })

  test('the arrows, Enter and Esc are the menu\'s; Esc closes it from the main process, and the keys are the program\'s again', () => {
    const desk = new Desk({})
    desk.typist.menu(true, ['KeyG'])
    desk.tap(VK_DOWN)
    desk.tap(VK_RETURN)
    desk.tap(VK_ESC)
    expect([taken(desk), desk.text]).toEqual([['ArrowDown', 'Enter', 'Escape'], ''])
    desk.typist.menu(false)
    desk.keys('g')
    expect([taken(desk).length, desk.text]).toEqual([3, 'g'])
  })

  test('another key closes it and goes through', () => {
    const desk = new Desk({})
    desk.typist.menu(true, ['KeyG'])
    desk.keys('a')
    desk.keys('g')
    expect([taken(desk), desk.text, closed(desk)]).toEqual([[], 'ag', 1])
  })

  test('a listed letter with Ctrl is the program\'s shortcut: the menu closes', () => {
    const desk = new Desk({})
    desk.typist.menu(true, ['KeyG'])
    desk.event(VK_LCONTROL, true)
    expect(desk.typist.key(VK_G, 0, true)).toBe(false)
    expect([taken(desk), closed(desk)]).toEqual([[], 1])
  })

  test('the menu key again is the key as ever, kept from the program, and no other key: the main process closes it', () => {
    const desk = new Desk({ keys: { menu: 'CapsLock' } })
    desk.tap(VK_CAPS)
    desk.typist.menu(true, ['KeyG'])
    desk.tap(VK_CAPS)
    expect([hotkeys(desk), closed(desk), desk.caps]).toEqual([2, 0, false])
  })

  test('a click outside closes it; a click on it leaves what was typed for the fix item', () => {
    const desk = new Desk({})
    desk.keys('ghbdtn')
    desk.typist.menu(true, ['KeyG'], { x: 100, y: 0, width: 300, height: 400 })
    desk.mouse('left-down', 120)
    desk.mouse('left-up', 120)
    expect(closed(desk)).toBe(0)
    desk.typist.menu(false)
    desk.typist.fixNow()
    desk.flush()
    expect(desk.text).toBe('привет')
    desk.typist.menu(true, ['KeyG'], { x: 100, y: 0, width: 300, height: 400 })
    desk.mouse('left-down', 20)
    expect(closed(desk)).toBe(1)
  })

  test('what was typed before it stays for the fix item, past the menu key and the letter', () => {
    const desk = new Desk({ keys: { menu: 'CapsLock' } })
    desk.keys('ghbdtn')
    desk.tap(VK_CAPS)
    desk.typist.menu(true, ['KeyB'])
    desk.tap(0x42)
    desk.typist.menu(false)
    desk.typist.fixNow()
    desk.flush()
    expect([desk.text, desk.layout]).toEqual(['привет', 'ru'])
  })

  test('another window in front, or two minutes gone, the keys are the program\'s', () => {
    const desk = new Desk({})
    desk.typist.menu(true, ['KeyG'])
    desk.hwnd = 2n
    desk.tick(150)
    expect(closed(desk)).toBe(1)
    desk.keys('g')
    expect(desk.text).toBe('g')
    desk.typist.menu(true, ['KeyG'])
    desk.wait(120_001)
    desk.keys('g')
    expect([closed(desk), desk.text]).toEqual([2, 'gg'])
  })

  test('the menu key stops a dictation on the full screen too', () => {
    const desk = new Desk({ keys: { menu: 'CapsLock' } })
    desk.typist.setDictating(true)
    desk.fullScreen = true
    desk.tap(VK_CAPS)
    expect(hotkeys(desk)).toBe(1)
  })
})

describe('the screenshot key', () => {
  const VK_SNAPSHOT = 0x2c
  const shots = (desk: Desk) => desk.sent.filter(m => m.type === 'hotkey' && m.action === 'shot').length
  /** Press and release, as the hook sees them: whether each was kept from Windows. */
  const press = (desk: Desk) => [desk.typist.key(VK_SNAPSHOT, 0x37, true), desk.typist.key(VK_SNAPSHOT, 0x37, false)]

  test('Print Screen is kept from Windows, its press and its release', () => {
    const desk = new Desk({ keys: { shot: 'PrintScreen' } })
    expect(press(desk)).toEqual([true, true])
    expect(shots(desk)).toBe(1)
  })

  test('Alt+Print Screen as the window key: kept from Windows, one press; nothing while the frame is open', () => {
    const desk = new Desk({ keys: { shotWindow: 'Alt+PrintScreen' } })
    const windowShots = () => desk.sent.filter(m => m.type === 'hotkey' && m.action === 'shotWindow').length
    desk.typist.key(0xa4, 0x38, true)
    expect(press(desk)).toEqual([true, true])
    expect(windowShots()).toBe(1)
    desk.typist.setShooting(true)
    expect(press(desk)).toEqual([true, true])
    expect(windowShots()).toBe(1)
    desk.typist.key(0xa4, 0x38, false)
  })

  test('with no key set, Print Screen is left to Windows', () => {
    const desk = new Desk({})
    expect(press(desk)).toEqual([false, false])
    expect(shots(desk)).toBe(0)
  })

  test('held down, it is one shot', () => {
    const desk = new Desk({ keys: { shot: 'PrintScreen' } })
    for (let i = 0; i < 4; i++) expect(desk.typist.key(VK_SNAPSHOT, 0x37, true)).toBe(true)
    desk.typist.key(VK_SNAPSHOT, 0x37, false)
    expect(shots(desk)).toBe(1)
  })

  test('over a video or a browser on the full screen it works; over a game it stays Windows’', () => {
    const video = new Desk({ keys: { shot: 'PrintScreen' } })
    video.fullScreen = true
    expect(press(video)).toEqual([true, true])
    expect(shots(video)).toBe(1)
    const game = new Desk({ keys: { shot: 'PrintScreen' } })
    game.fullScreen = true
    game.gameOn = true
    expect(press(game)).toEqual([false, false])
    expect(shots(game)).toBe(0)
  })

  test('over a game it stays Windows’ even when Kryakl is told not to keep quiet on the full screen', () => {
    const desk = new Desk({ quietFullScreen: false, keys: { shot: 'PrintScreen' } })
    desk.fullScreen = true
    desk.gameOn = true
    expect(press(desk)).toEqual([false, false])
    expect(shots(desk)).toBe(0)
  })

  test('while the frame is open the key takes the frame itself, never reaches Windows, and typing is left as typed', () => {
    const desk = new Desk({ autoFix: true, keys: { shot: 'PrintScreen' } })
    desk.typist.setShooting(true)
    expect(press(desk)).toEqual([true, true])
    expect(shots(desk)).toBe(1)
    desk.keys('ghbdtn ')
    expect(desk.text).toBe('ghbdtn ')
  })
})

describe('the recording key', () => {
  const VK_F9 = 0x78
  const videos = (desk: Desk) => desk.sent.filter(m => m.type === 'hotkey' && m.action === 'video').length
  const press = (desk: Desk) => [desk.typist.key(VK_F9, 0x43, true), desk.typist.key(VK_F9, 0x43, false)]

  test('over a game it stays the game’s, until a recording is running: then it stops it', () => {
    const desk = new Desk({ keys: { video: 'F9' } })
    desk.fullScreen = true
    desk.gameOn = true
    expect(press(desk)).toEqual([false, false])
    expect(videos(desk)).toBe(0)
    desk.typist.setVideoRecording(true)
    expect(press(desk)).toEqual([true, true])
    expect(videos(desk)).toBe(1)
  })

  test('while the frame is open it does nothing and never reaches a program', () => {
    const desk = new Desk({ keys: { video: 'F9' } })
    desk.typist.setShooting(true)
    expect(press(desk)).toEqual([true, true])
    expect(videos(desk)).toBe(0)
  })

  test('a recording stops from a program left out of the keys, as the key to start one is not there', () => {
    const desk = new Desk({ keys: { video: 'F9' }, apps: { 'game.exe': { off: ['keys'], layout: '' } } })
    desk.exe = 'game.exe'
    press(desk)
    expect(videos(desk)).toBe(0)
    desk.typist.setVideoRecording(true)
    expect(press(desk)).toEqual([true, true])
    expect(videos(desk)).toBe(1)
  })
})

describe('the layout and Caps Lock as Windows has them', () => {
  test('R3, Ctrl, нравится: typed right, nothing is touched, even while Windows names the old layout', () => {
    const desk = new Desk({ autoFix: true, keys: { switch: 'LeftControl' } })
    desk.keys('R3 ')
    desk.tap(VK_LCONTROL)
    desk.late = 20
    desk.keys('нравится ', 'ru')
    expect(desk.text).toBe('R3 нравится ')
    expect(desk.layout).toBe('ru')
  })

  test('a switch made elsewhere, named late: the word on screen is right, so it stays', () => {
    const desk = new Desk({ autoFix: true })
    desk.keys('R3 ')
    desk.switchBySystem('ru', 8)
    desk.keys('нравится ', 'ru')
    expect(desk.text).toBe('R3 нравится ')
  })

  test('Rkfcc and Pause: Класс with Caps Lock off, as it is on screen with it on', () => {
    const off = new Desk({ keys: { fix: 'Pause' } })
    off.keys('Rkfcc')
    off.tap(VK_PAUSE)
    expect(off.text).toBe('Класс')
    const on = new Desk({ keys: { fix: 'Pause' } })
    on.caps = true
    on.keys('Rkfcc')
    expect(on.text).toBe('rKFCC')
    on.tap(VK_PAUSE)
    expect(on.text).toBe('кЛАСС')
  })

  test('Caps Lock turned off without its key (Windows can do it on Shift) is noticed', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.caps = true
    desk.keys('a')
    desk.caps = false
    desk.wait(1500)
    desk.mouse('left-down', 0)
    desk.mouse('left-up', 0)
    desk.text = ''
    desk.keys('Rkfcc')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('Класс')
  })

  test('the fix key takes the last word only: R3 before it stays', () => {
    const desk = new Desk({ keys: { fix: 'Pause' } })
    desk.keys('R3 yhfdbncz')
    desk.tap(VK_PAUSE)
    expect(desk.text).toBe('R3 нравится')
  })
})

test('a dictation started before a picture went full screen still stops with its key; nothing else of Kryakl’s wakes', () => {
  const keys = { dictate: 'RightControl*2', translate: 'LeftControl*2' }
  const hotkeys = (desk: Desk) => desk.sent.filter(m => m.type === 'hotkey')
  const viewer = new Desk({ keys })
  viewer.fullScreen = true
  viewer.tap(0xa3)
  viewer.tap(0xa3)
  expect(hotkeys(viewer)).toEqual([])
  viewer.typist.setDictating(true)
  viewer.tap(0xa3)
  viewer.tap(0xa3)
  viewer.tap(VK_LCONTROL)
  viewer.tap(VK_LCONTROL)
  expect(hotkeys(viewer)).toEqual([{ type: 'hotkey', action: 'dictate' }])
  // Typing there meanwhile is left as typed, as in any full screen.
  const typing = new Desk({ autoFix: true, keys })
  typing.fullScreen = true
  typing.typist.setDictating(true)
  typing.keys('ghbdtn ')
  expect(typing.text).toBe('ghbdtn ')
})

describe('the zoom key', () => {
  const VK_F8 = 0x77
  const zooms = (desk: Desk) => desk.sent.filter(m => m.type === 'hotkey' && m.action === 'zoom').length
  const press = (desk: Desk) => [desk.typist.key(VK_F8, 0x42, true), desk.typist.key(VK_F8, 0x42, false)]

  test('over a game too, and kept from it', () => {
    const desk = new Desk({ keys: { zoom: 'F8' } })
    desk.typist.setVideoRecording(true)
    desk.fullScreen = true
    desk.gameOn = true
    expect(press(desk)).toEqual([true, true])
    expect(zooms(desk)).toBe(1)
  })

  test('in a program left out of the keys too', () => {
    const desk = new Desk({ keys: { zoom: 'F8' }, apps: { 'notepad.exe': { off: ['keys'], layout: '' } } })
    desk.exe = 'notepad.exe'
    desk.typist.setVideoRecording(true)
    expect(press(desk)).toEqual([true, true])
    expect(zooms(desk)).toBe(1)
  })

  test('held down, it is one press', () => {
    const desk = new Desk({ keys: { zoom: 'F8' } })
    desk.typist.setVideoRecording(true)
    for (let i = 0; i < 4; i++) desk.typist.key(VK_F8, 0x42, true)
    desk.typist.key(VK_F8, 0x42, false)
    expect(zooms(desk)).toBe(1)
  })
})

describe('the translation over the selection', () => {
  const VK_RSHIFT = 0xa1
  const VK_LMENU = 0xa4
  const asked = (desk: Desk) => desk.sent.filter(m => m.type === 'tipSelected')

  test('a drag with Shift held asks for it as Shift is let go, with where the mouse went down and up', () => {
    const desk = new Desk({ tip: 'Shift' })
    desk.event(VK_LSHIFT, true)
    desk.drag([10, 20], [200, 60])
    expect(asked(desk)).toEqual([])
    desk.event(VK_LSHIFT, false)
    expect(asked(desk)).toEqual([{ type: 'tipSelected', from: { x: 10, y: 20 }, to: { x: 200, y: 60 } }])
  })

  test('Shift pressed only at the end of the drag counts too; let go before the mouse, it does not', () => {
    const late = new Desk({ tip: 'Shift' })
    late.mouseAt('left-down', 10, 20)
    late.event(VK_LSHIFT, true)
    late.mouseAt('left-up', 200, 20)
    late.event(VK_LSHIFT, false)
    expect(asked(late)).toHaveLength(1)
    const early = new Desk({ tip: 'Shift' })
    early.event(VK_LSHIFT, true)
    early.mouseAt('left-down', 10, 20)
    early.event(VK_LSHIFT, false)
    early.mouseAt('left-up', 200, 20)
    expect(asked(early)).toEqual([])
  })

  test('both Shifts: asked once the last of them is up', () => {
    const desk = new Desk({ tip: 'Shift' })
    desk.event(VK_LSHIFT, true)
    desk.event(VK_RSHIFT, true)
    desk.drag([10, 20], [200, 20])
    desk.event(VK_LSHIFT, false)
    expect(asked(desk)).toEqual([])
    desk.event(VK_RSHIFT, false)
    expect(asked(desk)).toHaveLength(1)
  })

  test('another modifier with it, the feature off, or another key chosen: nothing', () => {
    const both = new Desk({ tip: 'Shift' })
    both.event(VK_LCONTROL, true)
    both.event(VK_LSHIFT, true)
    both.drag([10, 20], [200, 20])
    both.event(VK_LSHIFT, false)
    both.event(VK_LCONTROL, false)
    expect(asked(both)).toEqual([])
    for (const tip of ['', 'Control'] as const) {
      const desk = new Desk({ tip })
      desk.event(VK_LSHIFT, true)
      desk.drag([10, 20], [200, 20])
      desk.event(VK_LSHIFT, false)
      expect(asked(desk)).toEqual([])
    }
  })

  test('Shift with a plain click asks (it extends a selection); Ctrl with a plain click does not, with a drag it does', () => {
    const shift = new Desk({ tip: 'Shift' })
    shift.event(VK_LSHIFT, true)
    shift.drag([10, 20], [10, 20])
    shift.event(VK_LSHIFT, false)
    expect(asked(shift)).toHaveLength(1)
    const click = new Desk({ tip: 'Control' })
    click.event(VK_LCONTROL, true)
    click.drag([10, 20], [10, 20])
    click.event(VK_LCONTROL, false)
    expect(asked(click)).toEqual([])
    const drag = new Desk({ tip: 'Control' })
    drag.event(VK_LCONTROL, true)
    drag.drag([10, 20], [200, 20])
    drag.event(VK_LCONTROL, false)
    expect(asked(drag)).toHaveLength(1)
  })

  test('Alt with a double click asks, and its key-up waits behind a key that types nothing, so no menu opens', () => {
    const desk = new Desk({ tip: 'Alt' })
    desk.event(VK_LMENU, true)
    desk.drag([10, 20], [10, 20])
    desk.drag([10, 20], [10, 20])
    desk.event(VK_LMENU, false)
    expect(asked(desk)).toHaveLength(1)
    expect(desk.masked).toEqual([VK_LMENU])
  })

  test('a key typed between the mouse and Shift, another window in front, or a long wait calls it off', () => {
    const typed = new Desk({ tip: 'Shift' })
    typed.event(VK_LSHIFT, true)
    typed.drag([10, 20], [200, 20])
    typed.tap(0x41)
    typed.event(VK_LSHIFT, false)
    expect(asked(typed)).toEqual([])
    const moved = new Desk({ tip: 'Shift' })
    moved.event(VK_LSHIFT, true)
    moved.drag([10, 20], [200, 20])
    moved.hwnd = 2n
    moved.event(VK_LSHIFT, false)
    expect(asked(moved)).toEqual([])
    const slow = new Desk({ tip: 'Shift' })
    slow.event(VK_LSHIFT, true)
    slow.drag([10, 20], [200, 20])
    slow.wait(11_000)
    slow.event(VK_LSHIFT, false)
    expect(asked(slow)).toEqual([])
  })

  test('nothing over a full-screen program or in a program whose keys are left out', () => {
    const full = new Desk({ tip: 'Shift' })
    full.fullScreen = true
    full.tick(200)
    full.event(VK_LSHIFT, true)
    full.drag([10, 20], [200, 20])
    full.event(VK_LSHIFT, false)
    expect(asked(full)).toEqual([])
    const out = new Desk({ tip: 'Shift', apps: { 'notepad.exe': { off: ['keys'], layout: '' } } })
    out.event(VK_LSHIFT, true)
    out.drag([10, 20], [200, 20])
    out.event(VK_LSHIFT, false)
    expect(asked(out)).toEqual([])
  })

  test('the drag makes no Shift tap: Shift twice and the layout switch on a Ctrl tap stay still', () => {
    const desk = new Desk({ tip: 'Shift', keys: { switch: 'LeftControl', translate: 'LeftShift*2' } })
    desk.event(VK_LSHIFT, true)
    desk.drag([10, 20], [200, 20])
    desk.event(VK_LSHIFT, false)
    desk.tap(VK_LSHIFT)
    expect(desk.sent.filter(m => m.type === 'hotkey')).toEqual([])
    const ctrl = new Desk({ tip: 'Control', keys: { switch: 'LeftControl' } })
    ctrl.event(VK_LCONTROL, true)
    ctrl.drag([10, 20], [200, 20])
    ctrl.event(VK_LCONTROL, false)
    expect(asked(ctrl)).toHaveLength(1)
    expect(ctrl.layout).toBe('en')
  })

  test('while it shows, a click, a key or the wheel puts it away; a modifier alone does not', () => {
    const away = (desk: Desk) => desk.sent.filter(m => m.type === 'tipAway').length
    const desk = new Desk({ tip: 'Shift' })
    desk.typist.tip(true)
    desk.event(VK_LSHIFT, true)
    desk.event(VK_LSHIFT, false)
    expect(away(desk)).toBe(0)
    desk.tap(0x41)
    expect(away(desk)).toBe(1)
    desk.tap(0x42)
    expect(away(desk)).toBe(1)
    desk.typist.tip(true)
    desk.mouseAt('left-down', 5, 5)
    expect(away(desk)).toBe(2)
    desk.typist.tip(true)
    desk.mouseAt('wheel', 5, 5)
    expect(away(desk)).toBe(3)
  })
})

describe('the layout badge', () => {
  const VK_TAB = 0x09
  const box = { x: 100, y: 200, width: 300, height: 30 }
  const badges = (d: Desk) => d.sent.filter(m => m.type === 'layout' && m.badge)
  const answer = (d: Desk, field: string, rest: object = { box, how: 'field' }) => d.typist.placeIs({ id: d.places.at(-1) ?? 0, field, ...(field ? rest : {}) } as never)
  const desk = (config: Partial<KbdConfig> = {}) => {
    const d = new Desk({ badge: true, ...config })
    d.tick(150)
    return d
  }

  test("a switch shows at once by Windows' text cursor", () => {
    const d = desk()
    expect(badges(d)).toEqual([])
    d.caret = { x: 5, y: 6, h: 16 }
    d.layout = 'ru'
    d.tick(150)
    expect(badges(d)).toEqual([{ type: 'layout', layout: 'ru', caps: false, badge: true, caret: { x: 5, y: 6, h: 16 } }])
    expect(d.places).toEqual([])
  })

  test('a program that draws its own cursor is asked where it is, and the way found is said once', () => {
    const d = desk()
    for (const layout of ['ru', 'en']) {
      d.layout = layout
      d.tick(150)
      answer(d, 'f1', { box, caret: { x: 120, y: 205, h: 18 }, how: 'text' })
    }
    expect(badges(d)).toMatchObject([
      { layout: 'ru', caret: { x: 120, y: 205, h: 18 }, box },
      { layout: 'en', caret: { x: 120, y: 205, h: 18 }, box },
    ])
    expect(d.sent.filter(m => m.type === 'badgePlaced')).toEqual([{ type: 'badgePlaced', exe: 'notepad.exe', field: 'Edit', how: 'text' }])
  })

  test('no answer in time: by the pointer, and the late answer is dropped', () => {
    const d = desk()
    d.layout = 'ru'
    d.tick(150)
    d.tick(450)
    expect(badges(d)).toEqual([{ type: 'layout', layout: 'ru', caps: false, badge: true }])
    answer(d, 'f1')
    expect(badges(d)).toHaveLength(1)
  })

  test("a console never names its layout: the one Kryakl switched it to shows, and the tray's too", () => {
    const d = desk({ keys: { switch: 'LeftControl' } })
    d.field = ''
    d.refuses = true
    d.tap(VK_LCONTROL)
    d.tick(150)
    d.tick(5000)
    expect(d.sent.filter(m => m.type === 'layout').map(m => m.layout)).toEqual(['en', 'ru', 'ru'])
    expect(badges(d)).toHaveLength(1)
  })

  test('off: a click into a field asks nothing', () => {
    const d = desk()
    d.drag([1, 1], [1, 1])
    d.tick(150)
    expect(d.places).toEqual([])
  })

  test('a click into a new field shows it, another in the same one does not, and coming back does', () => {
    const d = desk({ badgeOnFocus: true })
    const click = (field: string, at?: object) => {
      d.drag([1, 1], [1, 1])
      d.tick(150)
      answer(d, field, at)
    }
    click('f1')
    expect(badges(d)).toMatchObject([{ layout: 'en', box }])
    click('f1')
    expect(badges(d)).toHaveLength(1)
    // A chat that makes its field anew in the same place.
    click('f1-again')
    expect(badges(d)).toHaveLength(1)
    click('')
    click('f1')
    expect(badges(d)).toHaveLength(2)
  })

  test('Tab asks; typing does not', () => {
    const d = desk({ badgeOnFocus: true })
    d.tick(150)
    answer(d, 'f1')
    const before = d.places.length
    d.keys('hello')
    d.tick(150)
    expect(d.places).toHaveLength(before)
    d.tap(VK_TAB)
    d.tick(150)
    expect(d.places).toHaveLength(before + 1)
  })

  test('not a text field yet: asked twice more, then left alone', () => {
    const d = desk({ badgeOnFocus: true })
    for (let i = 0; i < 8; i++) {
      d.tick(1000)
      if (d.places.length) answer(d, '')
    }
    expect(d.places).toHaveLength(3)
    expect(badges(d)).toEqual([])
  })

  test('another window within a program, a full screen and a program left out', () => {
    const d = desk({ badgeOnFocus: true })
    answer(d, 'f1')
    const asked = d.places.length
    d.focus = 7n
    d.tick(150)
    d.tick(150)
    expect(d.places).toHaveLength(asked + 1)
    answer(d, '')
    d.tick(5000)
    answer(d, 'f2', { box: { ...box, x: 900 }, how: 'field' })
    d.fullScreen = true
    d.drag([1, 1], [1, 1])
    const now = d.places.length
    d.tick(150)
    expect(d.places).toHaveLength(now)
    const out = desk({ badgeOnFocus: true, apps: { 'notepad.exe': { off: ['badge'], layout: '' } } })
    out.tick(150)
    expect(out.places).toEqual([])
  })
})
