// Why a download failed, in a shape a page can show: the site it came from
// and what went wrong there. A site blocked in the person's country shows as
// one that never answers or stops sending (2026-12-15: a person in Russia saw
// only "the download failed" for the natural voice, which comes from GitHub).

export type DownloadWhy =
  /** Nothing came for a minute. */
  | 'stalled'
  /** The site could not be reached at all: no name, no connection, a connection cut. */
  | 'unreachable'
  /** The server answered with an error status. */
  | 'http'
  /** The file came, but not as it should be (its size or checksum). */
  | 'broken'

export type DownloadFailure = { host: string; why: DownloadWhy; status?: number }

/** Whether a failure looks like a site that is blocked or too slow here, where a VPN or the files by hand help. */
export function looksBlocked(f: DownloadFailure): boolean {
  return f.why === 'stalled' || f.why === 'unreachable' || (f.why === 'http' && (f.status === 403 || f.status === 451))
}

/** The failure in English, for kryakl.log. */
export function failureText(f: DownloadFailure): string {
  const why = f.why === 'stalled' ? 'nothing came for a minute' : f.why === 'unreachable' ? 'could not be reached' : f.why === 'http' ? `answered HTTP ${f.status}` : 'the file came damaged'
  return `${f.host}: ${why}`
}
