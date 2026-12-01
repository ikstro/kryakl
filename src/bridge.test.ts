import { describe, expect, test } from 'vitest'

import { callAllowed, messageAllowed, openable, pageOf, patchAllowed, mediaAllowed } from './bridge'

const at = (page: string) => `file:///C:/Users/you/AppData/Local/Programs/kryakl/resources/app.asar/media/${page}?frame=dwm`

describe('which page sent a message', () => {
  test('each of Kryakl\'s pages by its file; anything else is another', () => {
    expect([pageOf(at('app.html')), pageOf(at('card.html')), pageOf(at('dictation.html')), pageOf(at('talk.html'))]).toEqual(['app', 'card', 'dictation', 'talk'])
    // The tray's panel is gone (2026-11-24): its page is no one's.
    expect(pageOf(at('tray.html'))).toBe('other')
    expect(pageOf(at('badge.html'))).toBe('other')
    expect(pageOf('https://evil.example/app.html')).toBe('other')
    expect(pageOf('')).toBe('other')
  })
})

describe('a page that shows text from outside opens, removes and exports nothing', () => {
  const dangerous = ['openPath', 'showInFolder', 'openLink', 'installSpeech', 'removeStored', 'cleanUp', 'removeSpare', 'useRecommended', 'moveToKryakl', 'importBackup', 'exportBackup', 'resetSettings', 'restartSpeech', 'reportProblem', 'openLogs', 'recordKeys']
  test.each(['card', 'dictation', 'talk'] as const)('the %s', page => {
    for (const type of dangerous) expect(messageAllowed(page, type), type).toBe(false)
  })
  test('the app window may', () => {
    for (const type of dangerous) expect(messageAllowed('app', type), type).toBe(true)
  })
  test('each page keeps what it does', () => {
    for (const type of ['ready', 'speak', 'speakNatural', 'stop', 'close', 'pin', 'maximize', 'height', 'copyText', 'pasteText', 'translateText', 'checkText', 'lookup', 'saveWord', 'unsaveWord', 'saveSettings', 'downloadNatural', 'openSpeechSettings']) expect(messageAllowed('card', type), type).toBe(true)
    for (const type of ['dictationReady', 'dictationTuck', 'dictationText', 'dictationAudio', 'dictationNote', 'dictationHeight', 'dictationCancelled', 'dictationFailed']) expect(messageAllowed('dictation', type), type).toBe(true)
  })
  test('a phrase\'s sound for Groq comes from the badge alone', () => {
    expect(messageAllowed('dictation', 'dictationPcm')).toBe(true)
    for (const page of ['app', 'card', 'talk', 'menu', 'shot', 'shots', 'record'] as const) expect(messageAllowed(page, 'dictationPcm'), page).toBe(false)
  })
  test('only the talk window talks to the duck: a model\'s words in the card cannot start a talk or speak for the person', () => {
    for (const type of ['talkStart', 'talkSay', 'talkInterrupt', 'talkClear', 'talkListen', 'talkReady', 'talkPin', 'talkWindow', 'talkContinue', 'talkDelete', 'talksClear']) {
      expect(messageAllowed('talk', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
    // It reads aloud, opens the word card, keeps a word and shows the red dot as the card and the Transcribe page do.
    for (const type of ['speak', 'speakNatural', 'stop', 'lookup', 'saveWord', 'unsaveWord', 'micRecording']) expect(messageAllowed('talk', type), type).toBe(true)
    expect(messageAllowed('card', 'micRecording')).toBe(false)
  })
  test('the talk window is opened from the app window only', () => {
    expect(messageAllowed('app', 'talkOpen')).toBe(true)
    for (const page of ['card', 'dictation', 'talk'] as const) expect(messageAllowed(page, 'talkOpen'), page).toBe(false)
  })
  test('an unknown page sends nothing', () => {
    expect(messageAllowed('other', 'ready')).toBe(false)
  })
})

describe('the menu on one key', () => {
  test('is a page of its own, sends its own messages and no other, and no other page sends them', () => {
    expect(pageOf('file:///C:/app/media/menu.html?lang=ru')).toBe('menu')
    for (const type of ['menuReady', 'menuHeight', 'menuHover', 'menuPick']) {
      expect(messageAllowed('menu', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation', 'talk'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
    for (const type of ['saveSettings', 'copyText', 'speak', 'tray', 'lookup', 'openLink']) expect(messageAllowed('menu', type), type).toBe(false)
  })

  test('changes no setting and calls nothing', () => {
    expect(patchAllowed('menu', { paused: true })).toBe(false)
    expect(callAllowed('menu', { call: 'speech', method: 'POST', route: '/dictate' })).toBe(false)
  })
})

describe('the translation over the selection', () => {
  test('is a page of its own, sends its own messages and no other, and no other page sends them', () => {
    expect(pageOf('file:///C:/app/media/tip.html?lang=uk&frame=dwm')).toBe('tip')
    for (const type of ['tipReady', 'tipSize']) {
      expect(messageAllowed('tip', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation', 'talk', 'menu', 'shot'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
    for (const type of ['saveSettings', 'copyText', 'speak', 'tray', 'lookup', 'openLink', 'menuPick', 'saveWord']) expect(messageAllowed('tip', type), type).toBe(false)
  })

  test('changes no setting, asks for no microphone and calls nothing', () => {
    expect(patchAllowed('tip', { tipOn: false })).toBe(false)
    expect(mediaAllowed('tip')).toBe(false)
    expect(callAllowed('tip', { call: 'speech', method: 'POST', route: '/dictate' })).toBe(false)
  })
})

describe('a screenshot', () => {
  test('is a page of its own, sends its own messages and no other, and no other page sends them', () => {
    expect(pageOf('file:///C:/app/media/shot.html?lang=ru')).toBe('shot')
    for (const type of ['shotReady', 'shotShown', 'shotBegan', 'shotHover', 'shotCancel', 'shotStyle', 'shotDone']) {
      expect(messageAllowed('shot', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation', 'talk', 'menu'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
    for (const type of ['saveSettings', 'copyText', 'speak', 'tray', 'lookup', 'openLink', 'menuPick']) expect(messageAllowed('shot', type), type).toBe(false)
  })

  test('changes no setting and calls nothing', () => {
    expect(patchAllowed('shot', { shotFolder: 'C:\\' })).toBe(false)
    expect(callAllowed('shot', { call: 'speech', method: 'POST', route: '/dictate' })).toBe(false)
  })

  test('its page alone asks to record a frame', () => {
    for (const type of ['shotRecord', 'shotSound']) {
      expect(messageAllowed('shot', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation', 'talk', 'menu', 'record', 'shots'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
  })
})

describe('the Screenshots window', () => {
  test('is a page of its own, sends its own messages and the look of what is drawn, and no other page sends its own', () => {
    expect(pageOf('file:///C:/app/media/shots.html?lang=uk')).toBe('shots')
    for (const type of ['shotsReady', 'shotsWant', 'shotsEdit', 'shotsAction', 'shotsDrag', 'shotsWindow']) {
      expect(messageAllowed('shots', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation', 'talk', 'menu', 'shot', 'record'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
    for (const type of ['shotStyle', 'shotTool']) expect(messageAllowed('shots', type), type).toBe(true)
    for (const type of ['saveSettings', 'copyText', 'openPath', 'shotDone', 'shotKeep', 'shotRecord', 'openLink']) expect(messageAllowed('shots', type), type).toBe(false)
  })

  test('changes no setting and calls nothing', () => {
    expect(patchAllowed('shots', { shotFolder: 'C:\\' })).toBe(false)
    expect(callAllowed('shots', { call: 'speech', method: 'POST', route: '/dictate' })).toBe(false)
  })
})

describe('a recording', () => {
  test('is a page of its own, sends its own messages and no other, and no other page sends them', () => {
    expect(pageOf('file:///C:/app/media/record.html?lang=ru')).toBe('record')
    for (const type of ['recordReady', 'recordSize', 'recordRolling', 'recordChunk', 'recordEnded', 'recordAct']) {
      expect(messageAllowed('record', type), type).toBe(true)
      for (const page of ['app', 'card', 'dictation', 'talk', 'menu', 'shot'] as const) expect(messageAllowed(page, type), `${page} ${type}`).toBe(false)
    }
    for (const type of ['saveSettings', 'copyText', 'openPath', 'showInFolder', 'openLink', 'shotDone']) expect(messageAllowed('record', type), type).toBe(false)
  })

  test('changes no setting and calls nothing', () => {
    expect(patchAllowed('record', { videoFolder: 'C:\\' })).toBe(false)
    expect(callAllowed('record', { call: 'speech', method: 'POST', route: '/dictate' })).toBe(false)
  })
})

describe('the microphone and the screen', () => {
  test('only for the pages that record', () => {
    for (const page of ['app', 'dictation', 'talk', 'record'] as const) expect(mediaAllowed(page), page).toBe(true)
    for (const page of ['card', 'menu', 'shot', 'other'] as const) expect(mediaAllowed(page), page).toBe(false)
  })
})

describe('which settings a page may change', () => {
  test('the card its reading mode, the app window any', () => {
    expect(patchAllowed('card', { oneAtATime: true })).toBe(true)
    expect(patchAllowed('app', { translationLevel: 'most', keepWords: [] })).toBe(true)
  })
  test('nothing more, nothing else', () => {
    expect(patchAllowed('card', { oneAtATime: true, translationLevel: 'most', model: 'most' })).toBe(false)
    expect(patchAllowed('card', { doubleCopy: false })).toBe(false)
    for (const page of ['dictation', 'other'] as const) expect(patchAllowed(page, { paused: true })).toBe(false)
    expect(patchAllowed('card', undefined)).toBe(false)
  })
})

describe('calls with an answer', () => {
  const speech = (method: string, route: string) => ({ call: 'speech', method, route }) as const
  test('the dictation badge dictates and records a note, and nothing else', () => {
    expect(callAllowed('dictation', speech('PUT', '/dictate/sessions/a1/3'))).toBe(true)
    expect(callAllowed('dictation', speech('POST', '/dictate?language=auto&expected=ru,en&strict=1&format=pcm16'))).toBe(true)
    expect(callAllowed('dictation', speech('POST', '/recordings'))).toBe(true)
    expect(callAllowed('dictation', speech('PUT', '/settings'))).toBe(false)
    expect(callAllowed('dictation', speech('GET', '/transcripts'))).toBe(false)
    expect(callAllowed('dictation', speech('GET', '/dictate/../transcripts'))).toBe(false)
    expect(callAllowed('dictation', speech('GET', '/dictateX'))).toBe(false)
    for (const route of ['/dictate/%2e%2e/transcripts', '/dictate/.%2E/settings', '/recordings/%2E%2E/transcripts/x', '/dictate\\..\\settings']) {
      expect(callAllowed('dictation', speech('GET', route)), route).toBe(false)
    }
    expect(callAllowed('dictation', { call: 'exportTranscript', id: 'x', format: 'txt', name: 'x' })).toBe(false)
  })
  test('the talk window only dictates: no note, no settings, no transcripts', () => {
    expect(callAllowed('talk', speech('POST', '/dictate/sessions'))).toBe(true)
    expect(callAllowed('talk', speech('PUT', '/dictate/sessions/a1/3'))).toBe(true)
    expect(callAllowed('talk', speech('POST', '/dictate?language=auto&expected=en&strict=1&format=pcm16'))).toBe(true)
    for (const route of ['/recordings', '/settings', '/transcripts', '/dictate/%2e%2e/transcripts', '/dictateX']) expect(callAllowed('talk', speech('GET', route)), route).toBe(false)
  })
  test('the card and the tray panel call nothing; the app window everything', () => {
    for (const page of ['card', 'other'] as const) expect(callAllowed(page, speech('GET', '/health'))).toBe(false)
    expect(callAllowed('app', speech('PUT', '/settings'))).toBe(true)
    expect(callAllowed('app', { call: 'pickFolder', title: 't', current: '' })).toBe(true)
  })
})

describe('what a page may open with the system', () => {
  const folders = new Set(['C:\\Users\\you\\Documents\\Kryakl\\Transcripts', '\\\\nas\\kb'])
  const isDirectory = (p: string) => folders.has(p)
  test('a folder, a note, a text file', () => {
    expect(openable('C:\\Users\\you\\Documents\\Kryakl\\Transcripts', isDirectory)).toBe(true)
    expect(openable('E:\\kb\\Inbox\\2026-10-30 Standup.md', isDirectory)).toBe(true)
    expect(openable('C:\\Users\\you\\AppData\\Roaming\\Kryakl\\kryakl.txt', isDirectory)).toBe(true)
    expect(openable('\\\\nas\\kb', isDirectory)).toBe(true)
  })
  test('never a program, a script, a shortcut, an address or a relative path', () => {
    for (const p of ['C:\\Windows\\System32\\calc.exe', '\\\\evil\\share\\p.exe', 'C:\\x\\run.bat', 'C:\\x\\a.cmd', 'C:\\x\\a.lnk', 'C:\\x\\a.url', 'C:\\x\\a.ps1', 'C:\\x\\a.js', 'C:\\x\\a.hta', 'https://evil.example', 'ms-settings:speech', 'file:///C:/x.exe', 'notes.md', 'C:notes.md', '\\\\?\\C:\\x.exe', '', undefined, 5]) {
      expect(openable(p, isDirectory), String(p)).toBe(false)
    }
  })
  test('a path that is not there is no folder', () => {
    expect(
      openable('C:\\gone', () => {
        throw new Error('ENOENT')
      }),
    ).toBe(false)
  })
})
