// A phrase going to Groq is shown twice over while it is spoken (2026-12-15, the
// owner: "the panel often says other words than the ones typed"): this
// computer's preview (Parakeet on the processor) has every word as it is said,
// and Groq's text, which is what is typed, comes piece by piece at the pauses.
// The panel shows Groq's text as it is, then the preview's words past it as a
// draft. Neither side knows the other's times, so the seam is found by the
// words: about as many preview words as Groq heard, moved to where Groq's last
// words are found in the preview. Pure, so it is tested.

/** A word as both recognizers may write it: lower case, letters and digits only, ё as е. */
function plain(word: string): string {
  return word
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/** Two words alike: the same, or the same first four letters (an ending heard otherwise). */
function alike(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  return a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4)
}

/** How far from the word count the seam is looked for, and how many of Groq's last words are matched there. */
const REACH = 5
const LAST = 3

/** The preview's words past what Groq has heard: shown as a draft after Groq's text. */
export function draftTail(confirmed: string, preview: string): string {
  const said = preview.trim().split(/\s+/).filter(Boolean)
  const heard = confirmed.trim().split(/\s+/).map(plain).filter(Boolean)
  if (!heard.length) return said.join(' ')
  const words = said.map(plain)
  const last = heard.slice(-LAST)
  let best = Math.min(words.length, heard.length)
  let score = -1
  for (let at = Math.max(0, heard.length - REACH); at <= Math.min(words.length, heard.length + REACH); at++) {
    let s = 0
    for (let k = 0; k < last.length; k++) if (alike(last[last.length - 1 - k] ?? '', words[at - 1 - k] ?? '')) s++
    const better = s > score || (s === score && Math.abs(at - heard.length) < Math.abs(best - heard.length))
    if (better) {
      score = s
      best = at
    }
  }
  return said.slice(best).join(' ')
}
