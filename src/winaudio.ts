// Windows' sound mixer through koffi, for quieter.ts (run in audio-worker.ts,
// never in the main process: the audio service can be slow to answer). Three
// parts, each called by hand as uia.ts calls UI Automation, by the place of a
// method in its table:
//   the sessions   Core Audio: every program's sound on every output, its
//                  volume read and set (IMMDeviceEnumerator, IAudioSessionManager2,
//                  IAudioSessionControl2, ISimpleAudioVolume; audiopolicy.h);
//   the players    WinRT's media controls, the players Windows' volume panel
//                  shows (Spotify, a browser's tab), paused and played again
//                  (Windows.Media.Control; the tables read from its metadata);
//   the microphone the consent store in the registry, which says which programs
//                  hold the microphone now (a call).

import koffi from 'koffi'

import { holdsMicrophone, micUserOf, type Mixer, type SessionView } from './quieter'

const ole32 = koffi.load('ole32.dll')
const kernel32 = koffi.load('kernel32.dll')
const advapi32 = koffi.load('advapi32.dll')
const combase = koffi.load('combase.dll')

const GUID = koffi.struct('AuGuid', { a: 'uint32', b: 'uint16', c: 'uint16', d: koffi.array('uint8', 8) })
const CoInitializeEx = ole32.func('int32 __stdcall CoInitializeEx(void *reserved, uint32 flags)')
const CoCreateInstance = ole32.func('int32 __stdcall CoCreateInstance(AuGuid *clsid, void *outer, uint32 ctx, AuGuid *iid, _Out_ void **out)')
const CoTaskMemFree = ole32.func('void __stdcall CoTaskMemFree(void *p)')

const OpenProcess = kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)')
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr process, uint32 flags, void *name, _Inout_ uint32 *size)')
const GetPackageFamilyName = kernel32.func('int32 __stdcall GetPackageFamilyName(intptr process, _Inout_ uint32 *length, void *name)')
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr handle)')

const RegOpenKeyExW = advapi32.func('int32 __stdcall RegOpenKeyExW(intptr key, str16 sub, uint32 options, uint32 sam, _Out_ intptr *result)')
const RegEnumKeyExW = advapi32.func('int32 __stdcall RegEnumKeyExW(intptr key, uint32 index, void *name, _Inout_ uint32 *length, void *reserved, void *cls, void *clsLength, void *time)')
const RegGetValueW = advapi32.func('int32 __stdcall RegGetValueW(intptr key, str16 sub, str16 value, uint32 flags, void *type, _Out_ uint64 *data, _Inout_ uint32 *size)')
const RegCloseKey = advapi32.func('int32 __stdcall RegCloseKey(intptr key)')

const RoInitialize = combase.func('int32 __stdcall RoInitialize(int32 type)')
const WindowsCreateString = combase.func('int32 __stdcall WindowsCreateString(str16 text, uint32 length, _Out_ void **string)')
const WindowsDeleteString = combase.func('int32 __stdcall WindowsDeleteString(void *string)')
const RoGetActivationFactory = combase.func('int32 __stdcall RoGetActivationFactory(void *classId, AuGuid *iid, _Out_ void **factory)')

const Release = koffi.proto('uint32 __stdcall AuRelease(void *self)')
const QueryInterface = koffi.proto('int32 __stdcall AuQueryInterface(void *self, AuGuid *iid, _Out_ void **out)')
const EnumAudioEndpoints = koffi.proto('int32 __stdcall AuEnumAudioEndpoints(void *self, int32 flow, uint32 mask, _Out_ void **out)')
const GetCountU = koffi.proto('int32 __stdcall AuGetCountU(void *self, _Out_ uint32 *count)')
const GetCountI = koffi.proto('int32 __stdcall AuGetCountI(void *self, _Out_ int32 *count)')
const ItemU = koffi.proto('int32 __stdcall AuItemU(void *self, uint32 index, _Out_ void **out)')
const ItemI = koffi.proto('int32 __stdcall AuItemI(void *self, int32 index, _Out_ void **out)')
const Activate = koffi.proto('int32 __stdcall AuActivate(void *self, AuGuid *iid, uint32 ctx, void *params, _Out_ void **out)')
const GetObject = koffi.proto('int32 __stdcall AuGetObject(void *self, _Out_ void **out)')
const GetInt = koffi.proto('int32 __stdcall AuGetInt(void *self, _Out_ int32 *value)')
const GetPid = koffi.proto('int32 __stdcall AuGetPid(void *self, _Out_ uint32 *pid)')
const SetMasterVolume = koffi.proto('int32 __stdcall AuSetMasterVolume(void *self, float level, AuGuid *context)')
const GetMasterVolume = koffi.proto('int32 __stdcall AuGetMasterVolume(void *self, _Out_ float *level)')
const GetBool8 = koffi.proto('int32 __stdcall AuGetBool8(void *self, _Out_ uint8 *value)')

const COINIT_MULTITHREADED = 0
const RO_INIT_MULTITHREADED = 1
const CLSCTX_ALL = 0x17
const E_RENDER = 0
const DEVICE_STATE_ACTIVE = 1
const SESSION_ACTIVE = 1
const SESSION_EXPIRED = 2
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
/** HKEY_CURRENT_USER, 0x80000001 widened with its sign as Windows does. */
const HKEY_CURRENT_USER = -2147483647
const KEY_READ = 0x20019
const RRF_RT_QWORD = 0x48
const MIC_STORE = 'Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone'
const PLAYING = 4
const PAUSED = 5
const ASYNC_STARTED = 0
const ASYNC_COMPLETED = 1
/** How long a player is waited for to say it paused or plays again. */
const PLAYER_WAIT_MS = 1500

const CLSID_MMDeviceEnumerator = guid('bcde0395-e52f-467c-8e3d-c4579291692e')
const IID_IMMDeviceEnumerator = guid('a95664d2-9614-4f35-a746-de8db63617e6')
const IID_IAudioSessionManager2 = guid('77aa99a0-1bd6-484f-8bc7-2c654c9a9b6f')
const IID_IAudioSessionControl2 = guid('bfb7ff88-7239-4fc9-8fa2-07c950be9c6d')
const IID_ISimpleAudioVolume = guid('87ce5498-68d6-44e5-9215-6da47ef883d8')
const IID_IAsyncInfo = guid('00000036-0000-0000-c000-000000000046')
const IID_ManagerStatics = guid('2050c4ee-11a0-57de-aed7-c97c70338245')
/** Passed with every volume Kryakl sets, so a program listening for changes can tell Kryakl's from its own. */
const KRYAKL_CONTEXT = guid('5a3f0f61-8f2e-4b7e-9b51-6b7279616b6c')

/**
 * The places in the tables: IUnknown's QueryInterface and Release; IMMDeviceEnumerator's EnumAudioEndpoints;
 * IMMDeviceCollection's GetCount and Item; IMMDevice's Activate; IAudioSessionManager2's GetSessionEnumerator;
 * IAudioSessionEnumerator's GetCount and GetSession; IAudioSessionControl(2)'s GetState, GetSessionIdentifier,
 * GetSessionInstanceIdentifier, GetProcessId; ISimpleAudioVolume's SetMasterVolume, GetMasterVolume, GetMute.
 * WinRT's (after IInspectable's six): the manager's statics RequestAsync; IAsyncOperation's GetResults;
 * IAsyncInfo's get_Status; the manager's GetSessions; IVectorView's GetAt and get_Size; a session's
 * GetPlaybackInfo, TryPlayAsync, TryPauseAsync; its playback info's get_PlaybackStatus.
 */
const QUERY_INTERFACE = 0
const RELEASE = 2
const ENUM_AUDIO_ENDPOINTS = 3
const COLLECTION_COUNT = 3
const COLLECTION_ITEM = 4
const ACTIVATE = 3
const GET_SESSION_ENUMERATOR = 5
const SESSIONS_COUNT = 3
const SESSIONS_ITEM = 4
const GET_STATE = 3
const GET_SESSION_IDENTIFIER = 12
const GET_SESSION_INSTANCE_IDENTIFIER = 13
const GET_PROCESS_ID = 14
const SET_MASTER_VOLUME = 3
const GET_MASTER_VOLUME = 4
const GET_MUTE = 6
const REQUEST_ASYNC = 6
const GET_RESULTS = 8
const GET_STATUS = 7
const GET_SESSIONS = 7
const VECTOR_GET_AT = 6
const VECTOR_SIZE = 7
const GET_PLAYBACK_INFO = 9
const TRY_PLAY = 10
const TRY_PAUSE = 11
const GET_PLAYBACK_STATUS = 7

function guid(text: string): Record<string, unknown> {
  const h = text.replace(/-/g, '')
  const d: number[] = []
  for (let i = 16; i < 32; i += 2) d.push(parseInt(h.slice(i, i + 2), 16))
  return { a: parseInt(h.slice(0, 8), 16), b: parseInt(h.slice(8, 12), 16), c: parseInt(h.slice(12, 16), 16), d }
}

/** A COM method: the function at `index` in the object's table. */
function method<T>(object: unknown, index: number, proto: ReturnType<typeof koffi.proto>): T {
  const table = koffi.decode(object, 'void *')
  return koffi.decode(koffi.decode(table, index * koffi.sizeof('void *'), 'void *'), proto) as T
}

function release(object: unknown): void {
  if (object) method<(self: unknown) => number>(object, RELEASE, Release)(object)
}

/** An object's other interface; undefined when it has none. */
function query(object: unknown, iid: Record<string, unknown>): unknown {
  const out: unknown[] = [null]
  return method<(self: unknown, iid: unknown, out: unknown[]) => number>(object, QUERY_INTERFACE, QueryInterface)(object, iid, out) < 0 ? undefined : (out[0] ?? undefined)
}

/** A method that hands back one object; undefined when it fails. */
function objectOf(object: unknown, index: number): unknown {
  const out: unknown[] = [null]
  return method<(self: unknown, out: unknown[]) => number>(object, index, GetObject)(object, out) < 0 ? undefined : (out[0] ?? undefined)
}

/** A string COM allocated (CoTaskMemAlloc), read and freed. */
function stringOf(object: unknown, index: number): string {
  const out: unknown[] = [null]
  if (method<(self: unknown, out: unknown[]) => number>(object, index, GetObject)(object, out) < 0 || !out[0]) return ''
  const text = koffi.decode(out[0], 'char16_t', -1) as string
  CoTaskMemFree(out[0])
  return text
}

/** A process's program: its full path in lower case and its package's family name; empty where Windows does not say. */
function programOf(pid: number): { exe: string; family: string } {
  if (!pid) return { exe: '', family: '' }
  const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
  if (!handle) return { exe: '', family: '' }
  try {
    const name = Buffer.alloc(2048)
    const size = [1024]
    const exe = QueryFullProcessImageNameW(handle, 0, name, size) ? name.toString('utf16le', 0, (size[0] ?? 0) * 2).toLowerCase() : ''
    const family = Buffer.alloc(512)
    const length = [256]
    const packaged = (GetPackageFamilyName(handle, length, family) as number) === 0
    return { exe, family: packaged ? family.toString('utf16le', 0, Math.max(0, (length[0] ?? 1) - 1) * 2).toLowerCase() : '' }
  } finally {
    CloseHandle(handle)
  }
}

/** The names of a registry key's subkeys. */
function subkeys(key: number | bigint): string[] {
  const names: string[] = []
  for (let i = 0; i < 2000; i++) {
    const name = Buffer.alloc(1024)
    const length = [512]
    if ((RegEnumKeyExW(key, i, name, length, null, null, null, null) as number) !== 0) break
    names.push(name.toString('utf16le', 0, (length[0] ?? 0) * 2))
  }
  return names
}

function qword(key: number | bigint, sub: string, value: string): number | bigint {
  const data: (number | bigint)[] = [0]
  const size = [8]
  return (RegGetValueW(key, sub, value, RRF_RT_QWORD, null, data, size) as number) === 0 ? (data[0] ?? 0) : 0
}

/** The programs that hold the microphone now, in lower case: full paths for desktop programs, family names for the Store's. */
export function microphoneUsers(): Set<string> {
  const users = new Set<string>()
  const root: (number | bigint)[] = [0]
  if ((RegOpenKeyExW(HKEY_CURRENT_USER, MIC_STORE, 0, KEY_READ, root) as number) !== 0 || !root[0]) return users
  const store = root[0]
  try {
    for (const name of subkeys(store)) {
      if (name === 'NonPackaged') {
        const desktop: (number | bigint)[] = [0]
        if ((RegOpenKeyExW(store, name, 0, KEY_READ, desktop) as number) !== 0 || !desktop[0]) continue
        try {
          for (const program of subkeys(desktop[0])) {
            if (holdsMicrophone(qword(desktop[0], program, 'LastUsedTimeStart'), qword(desktop[0], program, 'LastUsedTimeStop'))) users.add(micUserOf(program))
          }
        } finally {
          RegCloseKey(desktop[0])
        }
      } else if (holdsMicrophone(qword(store, name, 'LastUsedTimeStart'), qword(store, name, 'LastUsedTimeStop'))) users.add(micUserOf(name))
    }
  } finally {
    RegCloseKey(store)
  }
  return users
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** A WinRT operation waited for; its result's object, or for a yes or no `bool`; undefined when it failed or took too long. */
async function finished(operation: unknown, bool: boolean): Promise<unknown> {
  const info = query(operation, IID_IAsyncInfo)
  try {
    const began = Date.now()
    const status = [ASYNC_STARTED]
    while (true) {
      if (!info || method<(self: unknown, out: number[]) => number>(info, GET_STATUS, GetInt)(info, status) < 0) return undefined
      if (status[0] !== ASYNC_STARTED) break
      if (Date.now() - began > PLAYER_WAIT_MS) return undefined
      await sleep(5)
    }
    if (status[0] !== ASYNC_COMPLETED) return undefined
    if (bool) {
      const yes = [0]
      return method<(self: unknown, out: number[]) => number>(operation, GET_RESULTS, GetBool8)(operation, yes) < 0 ? undefined : yes[0] !== 0
    }
    return objectOf(operation, GET_RESULTS)
  } finally {
    release(info)
    release(operation)
  }
}

/** Windows' sound for quieter.ts; one per thread, which it initializes. */
export function createMixer(): Mixer {
  // A thread COM knows already keeps its kind: the answer does not matter.
  CoInitializeEx(null, COINIT_MULTITHREADED)
  RoInitialize(RO_INIT_MULTITHREADED)
  let enumerator: unknown
  /** The volume of each session of the last listing, held until a listing no longer has it. */
  let volumes = new Map<string, unknown>()
  let manager: unknown
  const players = new Map<string, unknown>()
  let next = 0

  const enumeratorOf = (): unknown => {
    if (enumerator) return enumerator
    const out: unknown[] = [null]
    if ((CoCreateInstance(CLSID_MMDeviceEnumerator, null, CLSCTX_ALL, IID_IMMDeviceEnumerator, out) as number) < 0 || !out[0]) return undefined
    return (enumerator = out[0])
  }

  /** One session's view, its volume kept in `seen`. */
  const viewOf = (control: unknown, seen: Map<string, unknown>): SessionView | undefined => {
    const two = query(control, IID_IAudioSessionControl2)
    if (!two) return undefined
    try {
      const state = [SESSION_EXPIRED]
      method<(self: unknown, out: number[]) => number>(two, GET_STATE, GetInt)(two, state)
      if (state[0] === SESSION_EXPIRED) return undefined
      const id = stringOf(two, GET_SESSION_INSTANCE_IDENTIFIER)
      const key = stringOf(two, GET_SESSION_IDENTIFIER)
      if (!id || !key) return undefined
      const volume = volumes.get(id) ?? seen.get(id) ?? query(control, IID_ISimpleAudioVolume)
      if (!volume) return undefined
      seen.set(id, volume)
      volumes.delete(id)
      const pid = [0]
      method<(self: unknown, out: number[]) => number>(two, GET_PROCESS_ID, GetPid)(two, pid)
      const level = [0]
      const muted = [0]
      method<(self: unknown, out: number[]) => number>(volume, GET_MASTER_VOLUME, GetMasterVolume)(volume, level)
      method<(self: unknown, out: number[]) => number>(volume, GET_MUTE, GetInt)(volume, muted)
      return { id, key, ...programOf(pid[0] ?? 0), volume: level[0] ?? 0, muted: !!muted[0], playing: state[0] === SESSION_ACTIVE }
    } finally {
      release(two)
    }
  }

  return {
    list(): SessionView[] {
      const views: SessionView[] = []
      const seen = new Map<string, unknown>()
      const top = enumeratorOf()
      const devices = top ? objectOfEnum(top) : undefined
      const held: unknown[] = []
      try {
        if (!devices) return views
        held.push(devices)
        const count = [0]
        method<(self: unknown, out: number[]) => number>(devices, COLLECTION_COUNT, GetCountU)(devices, count)
        for (let i = 0; i < (count[0] ?? 0); i++) {
          const device: unknown[] = [null]
          if (method<(self: unknown, index: number, out: unknown[]) => number>(devices, COLLECTION_ITEM, ItemU)(devices, i, device) < 0 || !device[0]) continue
          held.push(device[0])
          const manager: unknown[] = [null]
          if (method<(self: unknown, iid: unknown, ctx: number, params: unknown, out: unknown[]) => number>(device[0], ACTIVATE, Activate)(device[0], IID_IAudioSessionManager2, CLSCTX_ALL, null, manager) < 0 || !manager[0]) continue
          held.push(manager[0])
          const sessions = objectOf(manager[0], GET_SESSION_ENUMERATOR)
          if (!sessions) continue
          held.push(sessions)
          const n = [0]
          method<(self: unknown, out: number[]) => number>(sessions, SESSIONS_COUNT, GetCountI)(sessions, n)
          for (let j = 0; j < (n[0] ?? 0); j++) {
            const control: unknown[] = [null]
            if (method<(self: unknown, index: number, out: unknown[]) => number>(sessions, SESSIONS_ITEM, ItemI)(sessions, j, control) < 0 || !control[0]) continue
            try {
              const view = viewOf(control[0], seen)
              if (view) views.push(view)
            } finally {
              release(control[0])
            }
          }
        }
      } finally {
        for (const object of held.reverse()) release(object)
        // Sessions gone since the last listing: their volume is let go of.
        for (const volume of volumes.values()) release(volume)
        volumes = seen
      }
      return views
    },

    get(id: string): number | undefined {
      const volume = volumes.get(id)
      if (!volume) return undefined
      const level = [0]
      return method<(self: unknown, out: number[]) => number>(volume, GET_MASTER_VOLUME, GetMasterVolume)(volume, level) < 0 ? undefined : (level[0] ?? 0)
    },

    set(id: string, level: number): boolean {
      const volume = volumes.get(id)
      if (!volume) return false
      const clamped = Math.min(1, Math.max(0, level))
      return method<(self: unknown, level: number, context: unknown) => number>(volume, SET_MASTER_VOLUME, SetMasterVolume)(volume, clamped, KRYAKL_CONTEXT) >= 0
    },

    micUsers: microphoneUsers,

    async playing(): Promise<string[]> {
      if (!manager) {
        const name = 'Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager'
        const hstring: unknown[] = [null]
        if ((WindowsCreateString(name, name.length, hstring) as number) < 0) return []
        const statics: unknown[] = [null]
        try {
          if ((RoGetActivationFactory(hstring[0], IID_ManagerStatics, statics) as number) < 0 || !statics[0]) return []
        } finally {
          WindowsDeleteString(hstring[0])
        }
        try {
          const operation = objectOf(statics[0], REQUEST_ASYNC)
          manager = operation ? await finished(operation, false) : undefined
        } finally {
          release(statics[0])
        }
        if (!manager) return []
      }
      const list = objectOf(manager, GET_SESSIONS)
      if (!list) return []
      const ids: string[] = []
      try {
        const size = [0]
        method<(self: unknown, out: number[]) => number>(list, VECTOR_SIZE, GetCountU)(list, size)
        for (let i = 0; i < (size[0] ?? 0); i++) {
          const session: unknown[] = [null]
          if (method<(self: unknown, index: number, out: unknown[]) => number>(list, VECTOR_GET_AT, ItemU)(list, i, session) < 0 || !session[0]) continue
          if (statusOf(session[0]) === PLAYING) {
            const id = `player-${++next}`
            players.set(id, session[0])
            ids.push(id)
          } else release(session[0])
        }
      } finally {
        release(list)
      }
      return ids
    },

    async pause(id: string): Promise<boolean> {
      const session = players.get(id)
      if (!session) return false
      const operation = objectOf(session, TRY_PAUSE)
      return !!operation && (await finished(operation, true)) === true
    },

    async resume(id: string): Promise<boolean> {
      const session = players.get(id)
      // Played again only while still paused: one the person started, stopped or closed meanwhile is theirs.
      if (!session || statusOf(session) !== PAUSED) return false
      const operation = objectOf(session, TRY_PLAY)
      return !!operation && (await finished(operation, true)) === true
    },

    drop(id: string): void {
      release(players.get(id))
      players.delete(id)
    },
  }
}

/** The active outputs. */
function objectOfEnum(enumerator: unknown): unknown {
  const out: unknown[] = [null]
  return method<(self: unknown, flow: number, mask: number, out: unknown[]) => number>(enumerator, ENUM_AUDIO_ENDPOINTS, EnumAudioEndpoints)(enumerator, E_RENDER, DEVICE_STATE_ACTIVE, out) < 0 ? undefined : (out[0] ?? undefined)
}

/** A player's state (PLAYING, PAUSED…); -1 when it would not say. */
function statusOf(session: unknown): number {
  const info = objectOf(session, GET_PLAYBACK_INFO)
  if (!info) return -1
  try {
    const status = [-1]
    return method<(self: unknown, out: number[]) => number>(info, GET_PLAYBACK_STATUS, GetInt)(info, status) < 0 ? -1 : (status[0] ?? -1)
  } finally {
    release(info)
  }
}
