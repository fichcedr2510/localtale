# lt_textclean.py - TTS text cleanup for Chatterbox (LocalTale pack, MIT). Pure Python, no deps.
import re
import unicodedata
from typing import List

TURBO_TAGS = {"sigh", "gasp", "laugh", "chuckle", "giggle", "whispering", "whisper", "breath",
              "breathing", "groan", "cough", "sniff", "clear throat", "shush", "humming"}

ONOMATOPOEIA = r"(?:s?ch?lick|shlick|schlurp|slurp|plap|plop|pap|gluck|glk|gulk|squelch|squish|smooch|mwah|muah|chu|nngh+|ngh+|hnng+|hng+|haah|hah)"

_EMOJI = re.compile("[\U0001F000-\U0001FAFF\U00002600-\U000027BF\U0001F900-\U0001F9FF\u2190-\u21FF\u2300-\u23FF\u2B00-\u2BFF\uFE0F\u200D]")


def _fix_caps(m):
    w = m.group(0)
    return w if w in ("I", "OK") else w.lower()


def clean_for_tts(text: str, keep_turbo_tags: bool = False) -> str:
    if not text:
        return text
    t = unicodedata.normalize("NFKC", text)  # turns '…' into '...'
    t = t.replace("\r", "\n").replace("\ufeff", "").replace("\u200b", "")
    # bracket tags: keep for turbo if known, else drop
    def _tag(m):
        inner = m.group(1).strip().lower()
        return f" [{inner}] " if keep_turbo_tags and inner in TURBO_TAGS else " "
    t = re.sub(r"\[([^\]]{1,40})\]", _tag, t)
    if not keep_turbo_tags:
        t = re.sub(r"\[[^\]]*\]", " ", t)
    # quotes, emphasis markers, symbols, emojis
    t = re.sub(r"[\"\u201c\u201d\u201e\u00ab\u00bb*_`#|<>]", " ", t)
    t = _EMOJI.sub(" \x00 ", t)
    t = re.sub(r"[♥♡❤~^=+@\\/]+", " \x00 ", t)
    t = re.sub(r"\x00(?:\s*\x00)+", "\x00", t)
    t = re.sub(r"\x00(?=[\s\x00]*[A-Z])", ".", t)  # symbol before new sentence -> full stop
    t = t.replace("\x00", ",")
    # dashes: em/en dash or double hyphen -> comma pause
    t = re.sub(r"\s*(?:[\u2012-\u2015]|--+)\s*", ", ", t)
    # stutter 'Y-yes' -> 'yes'
    t = re.sub(r"\b([A-Za-z])-(?=\1)", "", t, flags=re.I)
    # repeated hyphen chains 'yes-yes-yes' -> 'yes, yes, yes'
    t = re.sub(r"\b(\w+)(?:-\1\b)+", lambda m: ", ".join([m.group(1)] + [m.group(1).lower()] * m.group(0).count("-")), t, flags=re.I)
    # onomatopoeia (whole words only)
    t = re.sub(r"\b" + ONOMATOPOEIA + r"\b[!.,?]*", " ", t, flags=re.I)
    # repeated letters: 3+ -> 2 ('ahhhhh' -> 'ahh', 'mmmmm' -> 'mm', 'sooo' -> 'soo')
    t = re.sub(r"([A-Za-z])\1{2,}", r"\1\1", t)
    # ALL CAPS words -> Capitalized
    t = re.sub(r"\b[A-Z]{2,}\b", _fix_caps, t)
    # ellipses: leading -> drop; before capital/end -> '.', else ','
    t = re.sub(r"^\s*\.{2,}\s*", "", t)
    t = re.sub(r"(?m)^\s*\.{2,}\s*", "", t)
    t = re.sub(r"\.{2,}(?=\s*[!?])", "", t)
    t = re.sub(r"\.{2,}", ".", t)  # ellipsis -> sentence end = real pause
    # punctuation runs
    t = re.sub(r"[!?]*\?[!?]*", "?", t)
    t = re.sub(r"!{2,}", "!", t)
    t = re.sub(r",(\s*,)+", ",", t)
    t = re.sub(r"\s+([,.!?;:])", r"\1", t)
    t = re.sub(r"([,;:])\s*([.!?])", r"\2", t)
    t = re.sub(r"^[\s,.;:]+", "", t)
    # lines -> sentences, every one ending with punctuation
    lines = []
    for ln in t.split("\n"):
        ln = re.sub(r"[ \t]+", " ", ln).strip(" ,;:")
        if not ln or not re.search(r"\w", ln):
            continue
        if ln[-1] not in ".!?":
            ln += "."
        lines.append(ln)
    t = " ".join(lines)
    t = re.sub(r"\s+", " ", t).strip()
    # punctuation directly followed by a letter: add a space
    t = re.sub(r"([,.!?])(?=[A-Za-z])", r"\1 ", t)
    # capitalize sentence starts
    t = re.sub(r"(^|[.!?]\s+)([a-z])", lambda m: m.group(1) + m.group(2).upper(), t)
    return t


def merge_short_chunks(chunks: List[str], min_len: int = 20) -> List[str]:
    out: List[str] = []
    carry = ""
    for c in chunks:
        c = (carry + " " + c).strip() if carry else c.strip()
        carry = ""
        if len(c) < min_len:
            carry = c
            continue
        out.append(c)
    if carry:
        if out:
            out[-1] = out[-1] + " " + carry
        else:
            out.append(carry)
    return out

# ---------------------------------------------------------------------------
# v3: pause-aware segmentation (sentence / comma / ellipsis pauses)
# ---------------------------------------------------------------------------
def segment_for_tts(text, keep_turbo_tags=False, merge_below=30, sentence_ms=700,
                    comma_ms=300, ellipsis_ms=900, comma_min_side=30, comma_split=True):
    """Returns list of (chunk_text, pause_after_ms)."""
    if not text:
        return []
    t = unicodedata.normalize("NFKC", text).replace("\ufeff", "").replace("\u200b", "")
    parts = re.split(r"\.{2,}", t)  # ellipses -> long pause
    segs = []
    for pi, part in enumerate(parts):
        cleaned = clean_for_tts(part, keep_turbo_tags=keep_turbo_tags)
        if not cleaned or not re.search(r"[A-Za-z]", cleaned):
            if segs and pi < len(parts) - 1:
                segs[-1] = (segs[-1][0], max(segs[-1][1], ellipsis_ms))
            continue
        sentences = [s for s in re.split(r"(?<=[.!?])\s+", cleaned) if s.strip()]
        for s in sentences:
            pieces = s.split(", ") if comma_split else [s]
            cur = ""
            for k, pc in enumerate(pieces):
                rest = ", ".join(pieces[k:])
                if cur and len(cur) >= comma_min_side and len(rest) >= comma_min_side:
                    segs.append((cur + ",", comma_ms))
                    cur = pc
                else:
                    cur = (cur + ", " + pc) if cur else pc
            if cur:
                segs.append((cur, sentence_ms))
        if pi < len(parts) - 1 and segs:
            segs[-1] = (segs[-1][0], ellipsis_ms)
    # merge too-short segments into the next one (prevents mumbled tiny chunks)
    out = []
    carry = None
    for txt, p in segs:
        if carry:
            txt = carry + " " + txt
            carry = None
        if len(txt) < merge_below:
            carry = txt
            continue
        out.append((txt, p))
    if carry:
        if out:
            out[-1] = (out[-1][0] + " " + carry, out[-1][1])
        else:
            out.append((carry, sentence_ms))
    return out


def trim_edges(audio, sr, keep_ms=70, frame_ms=10, rel_thresh=0.02, abs_thresh=0.004):
    """Trim leading/trailing silence of one chunk so configured pauses are exact."""
    import numpy as np
    a = np.asarray(audio)
    if a.size == 0:
        return a
    f = max(1, int(sr * frame_ms / 1000))
    n = a.size // f
    if n < 3:
        return a
    rms = np.sqrt(np.mean(a[: n * f].reshape(n, f).astype(np.float64) ** 2, axis=1))
    thr = max(abs_thresh, rel_thresh * float(rms.max()))
    idx = np.where(rms > thr)[0]
    if idx.size == 0:
        return a
    keep = int(sr * keep_ms / 1000)
    start = max(0, idx[0] * f - keep)
    end = min(a.size, (idx[-1] + 1) * f + keep)
    return a[start:end]