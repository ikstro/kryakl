"""Phrases Whisper writes where nobody said them.

Whisper learned from subtitles, and subtitles end in credits and sign-offs: in a
pause, a breath, the silence a short phrase is padded with, it may write
"Субтитры сделал DimaTorzok" or "Продолжение следует..." though nobody said so.
Three kinds, each cut on its own terms:

- credits ("Субтитры сделал DimaTorzok", "Редактор субтитров А.Синецкая",
  "Subtitles by the Amara.org community"): nobody says them; cut wherever they are.
- sign-offs of a video ("Спасибо за просмотр!", "Продолжение следует...",
  "Подписывайтесь на канал", "Thanks for watching!", a talk's "Спасибо за внимание"): at the end of the text or as
  all of it. A dictation never ends so, so there they are cut always; in a
  recording someone may say them, so only when the sound does not carry them
  (`Sound.weak`) or there is more text than sound (`Sound.too_fast`).
- thanks ("Спасибо.", "Thank you."): people say them all
  the time, so only when they are all of the text and the sound does not carry it;
  in dictation also at the end of a longer text when the last of two or more pieces
  Whisper heard does not carry it (`Sound.end_weak`; Groq wrote "…сделать. Спасибо."
  over a phrase's trailing silence, 2026-11-23).
- murmurs ("you"): a lone word Whisper writes for a breath; all of a dictated phrase,
  always cut; in a recording only when the sound does not carry it.
- hesitations ("Э-э", "Эм", "um"): sounds, not words; cut wherever they stand in a
  dictated phrase (`hesitations`), never in a recording, which keeps what was said.

The thresholds are first guesses, to be tuned on the owner's recordings (bench.py):
the app log counts every cut (never its words).
"""

from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass

log = logging.getLogger("kryakl.phantoms")

# Whisper's own measures of a segment: the chance there was no speech, and how sure it was of its words.
NO_SPEECH = 0.4
LOW_LOGPROB = -0.8
# Letters and digits a second that nobody speaks faster than (dictation runs at 10–15).
FAST = 22.0

_SENTENCE_END = r"[^.!?…\n]*[.!?…]*"

CREDITS = [re.compile(p, re.IGNORECASE) for p in (
    r"[^.!?…\n]*\bdima\s?torzok\b" + _SENTENCE_END,
    r"[^.!?…\n]*\bamara\.org\b" + _SENTENCE_END,
    r"[^.!?…\n]*\bcastingwords\b" + _SENTENCE_END,
    r"\b(?:субтитры|субтитри)\s+(?:сделал|сделала|сделаны|делал|создавал|создал|подготовил|подготовила|подогнал|"
    r"зробив|зробила|зроблені|створив|створено|створені|підготував)\s" + _SENTENCE_END,
    r"\b(?:спасибо|дякую)\s+за\s+субтитр[ыи]\s" + _SENTENCE_END,
    r"\bредактор\s+субтитр(?:ов|ів)\s+[^\n]*?(?:[.!?…](?=\s|$)|$)",
    r"\bкоректор\w*\s+[А-ЯЁІЇЄҐ]\.\s?[А-ЯЁІЇЄҐ][\w-]+[.!]*",
    r"\bкорректор\s+[А-ЯЁ]\.\s?[А-ЯЁ][\w-]+[.!]*",
    r"\b(?:subtitles|captions|subtitled|captioned)\s+by\s+(?:the\s+)?(?:amara|castingwords|rev\.com)" + _SENTENCE_END,
)]

SIGN_OFFS = [re.compile(p) for p in (
    # ru
    r"(?:всем )?спасибо за просмотр(?: (?:этого )?видео)?",
    r"продолжение следует",
    r"(?:и )?подписывайтесь на (?:наш |мой |этот )?канал",
    r"(?:и )?подпишись на (?:наш |мой )?канал",
    r"(?:ставьте|ставим) лайк(?:и)?(?: и подписывайтесь на (?:наш |мой )?канал)?",
    r"до (?:встречи|скорой встречи) в (?:следующем|новом) (?:видео|выпуске)",
    # A talk's last words, not a dictation's (2026-12-17, the owner: DeepInfra typed them, which says nothing of
    # its sound, so `end_weak` could not hold them back as thanks).
    r"(?:всем )?(?:большое )?спасибо (?:вам )?за (?:ваше )?внимание",
    # uk
    r"(?:всім )?дякую за перегляд",
    r"далі буде",
    r"продовження (?:буде|слідує)",
    r"(?:і )?підписуй(?:те)?с[ья] на (?:наш |мій )?канал",
    r"(?:ставте|ставимо) лайк(?:и)?(?: і підписуйтеся на канал)?",
    r"(?:всім )?(?:щиро )?дякую (?:вам )?за (?:вашу )?увагу",
    # en
    r"(?:thank you|thanks)(?: (?:so|very) much)? for watching",
    r"(?:please )?(?:like and )?subscribe(?: to (?:my|our|the) channel)?",
    r"see you in the next (?:video|one|episode)",
    r"to be continued",
    r"(?:thank you|thanks)(?: (?:so|very) much)? for your attention",
)]

THANKS = [re.compile(p) for p in (
    r"(?:большое )?спасибо(?: большое| вам)?",
    r"(?:щиро )?дякую(?: вам)?",
    r"thank you(?: (?:so|very) much)?",
    r"thanks(?: a lot)?",
)]

# What Whisper writes for a breath or a murmur it could not read: never a dictated phrase on its
# own (2026-11-11: faint Ukrainian raised by audio.lift came out "you" with turbo, 6 of 120).
MURMURS = [re.compile(p) for p in (
    r"you",
    r"come on",
)]

_SENTENCE = re.compile(r"[^.!?…\n]+(?:[.!?…]+|$)")


@dataclass
class Sound:
    """What the sound behind a text says of it: the seconds of speech, Whisper's no-speech chance, its mean log probability."""

    seconds: float | None = None
    no_speech: float = 0.0
    logprob: float = 0.0
    end_weak: bool = False  # the last of two or more segments is weak: the text's end was not heard as speech

    @property
    def weak(self) -> bool:
        return self.no_speech >= NO_SPEECH or self.logprob <= LOW_LOGPROB

    def too_fast(self, text: str) -> bool:
        return bool(self.seconds) and sum(c.isalnum() for c in text) / self.seconds > FAST


def _norm(sentence: str) -> str:
    s = sentence.casefold().replace("ё", "е").replace("’", "'")
    return " ".join(re.sub(r"[^\w' ]+", " ", s).split())


def _is(patterns: list[re.Pattern], sentence: str) -> bool:
    s = _norm(sentence)
    return any(p.fullmatch(s) for p in patterns)


def _merge(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    for a, b in sorted(spans):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def phantoms(text: str, sound: Sound, dictation: bool) -> list[tuple[int, int]]:
    """Where in `text` Whisper wrote what nobody said: (start, end) spans, in order, not overlapping."""
    cut = [m.span() for p in CREDITS for m in p.finditer(text) if m.group().strip()]
    cut = _merge(cut)

    def inside(a: int, b: int) -> bool:
        return any(x <= a and b <= y for x, y in cut)

    sentences = [m.span() for m in _SENTENCE.finditer(text) if m.group().strip() and not inside(*m.span())]
    left = lambda: " ".join(text[a:b] for a, b in sentences)  # noqa: E731
    while sentences:
        a, b = sentences[-1]
        last = text[a:b]
        whole = len(sentences) == 1
        if _is(SIGN_OFFS, last):
            if not (dictation or sound.weak or sound.too_fast(left())):
                break
        elif _is(THANKS, last):
            if not ((whole and sound.weak) or (dictation and not whole and sound.end_weak)):
                break
        elif _is(MURMURS, last):
            if not (whole and (dictation or sound.weak)):
                break
        else:
            # A sign-off glued to the last words with no full stop between, "…проанализирую почему Продолжение
            # следует..." (2026-12-16): only in dictation, only from a word that opens with a capital.
            tail = _sign_off_tail(last) if dictation else -1
            if tail > 0:
                cut.append((a + tail, b))
            break
        cut.append((a, b))
        sentences.pop()
    if dictation:
        # A sign-off in the middle, where the person only paused (2026-12-16): a sentence of nothing else goes.
        cut += [(a, b) for a, b in sentences if _is(SIGN_OFFS, text[a:b])]
    return _merge(cut)


def _sign_off_tail(sentence: str) -> int:
    """Where a sign-off opens inside the end of a sentence (a capital after a word), else -1."""
    for m in re.finditer(r"[\w,]\s+(?=[^\W\d_])", sentence):
        at = m.end()
        if sentence[at].isupper() and _is(SIGN_OFFS, sentence[at:]):
            return at
    return -1


def _without(text: str, spans: list[tuple[int, int]]) -> str:
    kept, at = [], 0
    for a, b in spans:
        kept.append(text[at:a])
        at = b
    kept.append(text[at:])
    out = " ".join("".join(kept).split())
    return re.sub(r"\s+([,.!?…;:])", r"\1", out).strip(" ,;:—-")


def clean(text: str, sound: Sound, dictation: bool) -> str:
    """The text without what Whisper made up (see the module's note)."""
    if dictation:
        text = hesitations(text)
    spans = phantoms(text, sound, dictation)
    if not spans:
        return text
    # How much, never what: were a cut ever wrong, the log would hold what the person said.
    log.info("cut what nobody said: %d piece(s), %d letters", len(spans), sum(b - a for a, b in spans))
    return _without(text, spans)


# A pause is not a mark (2026-11-20). A dictation is recognized in pieces cut at the person's
# pauses, and a piece that ends mid-sentence is, to Whisper, a subtitle line cut short: it ends
# it in "..." and may open the next with "...". Of the owner's 200 phrases of a day, 14 had such
# an ellipsis inside ("В какой-то момент... я увидел"), 9 of them with the sentence going on in
# lower case after it. Those go; before a capital it stays (Whisper heard a new sentence), and
# at the very end too (the owner, 2026-11-20: a phrase let go of mid-thought says so).
MEND_PAUSES = True
_DOTS = r"(?<![?!.])(?:…|\.{2,})"  # not the dots of "?.."
_OPENING = re.compile(rf"(^|\s){_DOTS}(?=\w)")  # "...по сценарию": a subtitle line that goes on
_PAUSE = re.compile(rf"\s*{_DOTS}(?:\s*{_DOTS})*\s+(?=(\S+))")
_TRAILING = re.compile(rf"\s*{_DOTS}\s*$")
_I = re.compile(r"I(?:['’](?:m|ll|ve|d))?(?![\w'’])")  # English's only capital inside a sentence


def _small(letter: str) -> bool:
    """A small letter of a script that opens its sentences with a capital (Georgian's letters count as small, and it has none)."""
    return letter.islower() and unicodedata.name(letter, "").split(" ")[0] in ("LATIN", "CYRILLIC", "GREEK", "ARMENIAN")


def seam_open(before: str, following: str) -> str:
    """A full stop at a seam is the piece's end, not the sentence's (2026-12-17, the owner: "Я вижу. проверим
    как она тормозит"): a piece cut at a pause is a whole text to Whisper, which closes it with a full stop,
    and the next piece goes on in a small letter. Then the stop goes; before a capital, a digit, and for "?"
    and "!" it stays."""
    if not MEND_PAUSES or not before.endswith(".") or before[-2:-1] in (".", "!", "?", "…"):
        return before
    after = following.lstrip("«\"“„'‘([")
    return before[:-1] if after and _small(after[0]) else before


def pauses(text: str) -> str:
    """A dictated text without the ellipses its sentences go on after."""
    if not MEND_PAUSES or ("…" not in text and ".." not in text):
        return text
    mended = 0

    def mend(m: re.Match) -> str:
        nonlocal mended
        after = m.group(1).lstrip("«\"“„'‘([")
        if not (_small(after[:1]) or _I.match(after)):
            return m.group(0)
        mended += 1
        return " "

    out = _PAUSE.sub(mend, _OPENING.sub(r"\1", text))
    if out == text:
        return text
    # How many, never what.
    if mended:
        log.info("a pause was not a mark: %d ellipsis(es) a sentence went on after", mended)
    return out.strip()


# Hesitation sounds Whisper sometimes writes in a dictated phrase (2026-12-17, the owner: "слова-паразиты"):
# sounds only, never a word that means something ("ну", "типа", "как бы" are Text editing's to drop);
# "ее" is "её" without its dots and "хм", "hmm" are written on purpose, so they stay.
_HESITATION = re.compile(
    r"(?<!\w)(?:э+(?:-э+)+|э{2,}|эм+|э-м+|м-м+|м{3,}|е-е+(?:-е+)*|uh+|uhm+|um+|erm+|ehm+)(?!\w)[,.…]*\s*",
    re.IGNORECASE,
)


def hesitations(text: str) -> str:
    """A dictated text without the hesitation sounds Whisper wrote ("Э-э, я думаю" → "Я думаю")."""
    found = list(_HESITATION.finditer(text))
    if not found:
        return text
    out, at = "", 0
    for m in found:
        out += text[at:m.start()]
        at = m.end()
        # A sentence the sound opened opens with its next word, in a capital.
        if at < len(text) and re.search(r"(?:^|[.!?…])\s*$", out) and text[at].islower():
            text = text[:at] + text[at].upper() + text[at + 1:]
    out += text[at:]
    out = re.sub(r"\s+([,.!?…;:])", r"\1", " ".join(out.split())).strip(" ,;:—-")
    # "Думаю, эм.": the sentence's own end mark stays.
    mark = re.search(r"[.!?…]+$", text.rstrip())
    if out and mark and not re.search(r"[.!?…]$", out):
        out += mark.group()
    log.info("hesitation sounds cut: %d", len(found))
    return out


def open_ended(text: str) -> str:
    """The text as the next piece of a dictation is told it: without the ellipsis a cut piece ends in,
    so Whisper goes on with the sentence."""
    return _TRAILING.sub("", text)


def clean_segment(segment: dict, sound: Sound) -> dict | None:
    """A recording's segment ({start, end, text, words}) without its made-up phrases and their words; None when nothing is left."""
    text = segment["text"]
    spans = phantoms(text, sound, dictation=False)
    if not spans:
        return segment
    # How much, never what: were a cut ever wrong, the log would hold what the person said.
    log.info("cut what nobody said: %d piece(s), %d letters", len(spans), sum(b - a for a, b in spans))
    kept = _without(text, spans)
    if not kept:
        return None
    words, at = [], 0
    for w in segment["words"]:
        token = w["word"].strip()
        found = text.find(token, at) if token else -1
        if found < 0:
            words.append(w)
            continue
        at = found + len(token)
        if not any(a <= found and at <= b for a, b in spans):
            words.append(w)
    start = words[0]["start"] if words else segment["start"]
    end = words[-1]["end"] if words else segment["end"]
    return {**segment, "start": start, "end": end, "text": kept, "words": words}
