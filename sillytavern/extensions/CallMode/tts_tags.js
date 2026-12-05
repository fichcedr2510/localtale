// callmode 2026-11-15: Grok Voice speech tags for streamed call TTS (pure, no DOM).
// Official xAI TTS tags only (docs.x.ai text-to-speech, 14 inline + 12 wrapping).
export const INLINE = ['pause', 'long-pause', 'hum-tune', 'laugh', 'chuckle', 'giggle', 'cry', 'tsk', 'tongue-click', 'lip-smack', 'breath', 'inhale', 'exhale', 'sigh'];
export const WRAP = ['soft', 'whisper', 'loud', 'build-intensity', 'decrease-intensity', 'higher-pitch', 'lower-pitch', 'slow', 'fast', 'sing-song', 'singing', 'emphasis'];
const W = WRAP.join('|');
const I = INLINE.join('|');
const ALIAS = { lipsmack: 'lip-smack', 'lip smack': 'lip-smack', smack: 'lip-smack', tongueclick: 'tongue-click', 'tongue click': 'tongue-click', hum: 'hum-tune', 'hum tune': 'hum-tune', 'long pause': 'long-pause' };

/** Remove HTML/markup tags but keep official wrapping speech tags. */
export function stripNonSpeechMarkup(text) {
  return String(text || '').replace(new RegExp(`<(?!/?(?:${W})>)[^<>]*>`, 'gi'), '');
}

/**
 * Convert curly speech tags to official tags while text streams in.
 * `st` keeps open `{whisper: ...` spans whose closing brace has not arrived yet.
 */
export function convertCurlyStreaming(text, st) {
  let out = String(text || '');
  st.open = st.open || [];
  // Close spans opened in an earlier pass
  while (st.open.length) {
    const i = out.indexOf('}');
    const j = out.indexOf('{');
    if (i < 0 || (j >= 0 && j < i)) break;
    const name = st.open.pop();
    out = out.slice(0, i) + `</${name}>` + out.slice(i + 1);
  }
  out = out.replace(/\{\s*([a-zA-Z][a-zA-Z _-]{0,24}?)\s*\}/g, (m, raw) => {
    const k = raw.toLowerCase().trim().replace(/_/g, ' ');
    const a = ALIAS[k] || ALIAS[k.replace(/\s+/g, '-')];
    return a ? `[${a}]` : m;
  });
  out = out.replace(new RegExp(`\\{\\s*(${W})\\s*:([^{}]*)\\}`, 'gi'), (_, n, b) => `<${n.toLowerCase()}>${b.trim()}</${n.toLowerCase()}>`);
  out = out.replace(new RegExp(`\\{(${W})\\}([^{}]*?)\\{/\\1\\}`, 'gi'), (_, n, b) => `<${n.toLowerCase()}>${b}</${n.toLowerCase()}>`);
  out = out.replace(new RegExp(`\\{(${I})\\}`, 'gi'), (_, n) => `[${n.toLowerCase()}]`);
  out = out.replace(new RegExp(`\\{/(${W})\\}`, 'gi'), (_, n) => `</${n.toLowerCase()}>`);
  out = out.replace(new RegExp(`\\{(${W})\\}`, 'gi'), (_, n) => `<${n.toLowerCase()}>`);
  // Unclosed `{whisper:` -> open now, close at the next `}`
  out = out.replace(new RegExp(`\\{\\s*(${W})\\s*:\\s*`, 'gi'), (_, n) => { st.open.push(n.toLowerCase()); return `<${n.toLowerCase()}>`; });
  // Unknown short {tag} -> drop so TTS never reads tag names
  out = out.replace(/\{([a-zA-Z][a-zA-Z0-9 _-]{0,24})\}/g, (m, raw) => (raw.trim().split(/\s+/).length <= 3 ? ' ' : m));
  // `<soft> text` -> `<soft>text` (streamed `{soft:` is often followed by a space in the next delta)
  out = out.replace(new RegExp(`<(${W})>[ \\t]+(?=\\S)`, 'gi'), '<$1>');
  return out;
}

/** Move a cut back so it never splits a [tag], <tag> or an unfinished {curly} token. Returns -1 if nothing safe. */
export function safeCut(text, cut) {
  if (cut <= 0) return cut;
  const head = text.slice(0, cut);
  let pos = cut;
  for (const [o, c] of [['[', ']'], ['<', '>'], ['{', '}']]) {
    const lo = head.lastIndexOf(o);
    if (lo >= 0 && head.lastIndexOf(c) < lo && cut - lo <= 40) pos = Math.min(pos, lo);
  }
  if (pos === cut) return cut;
  return head.slice(0, pos).trim() ? pos : -1;
}

/** Wrapping tags still open at the end of `text`, in order. */
export function openWraps(text) {
  const stack = [];
  const re = new RegExp(`<(/?)(${W})>`, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const n = m[2].toLowerCase();
    if (m[1]) { const i = stack.lastIndexOf(n); if (i >= 0) stack.splice(i, 1); } else stack.push(n);
  }
  return stack;
}

/** Close open wraps for a self-contained TTS request; return prefix to reopen them in the next chunk. */
export function closeForSend(text) {
  // drop empty pairs left by a reopen prefix (`<whisper></whisper>`)
  for (let n = 0; n < 4; n++) {
    const t2 = text.replace(new RegExp(`<(${W})>\\s*</\\1>`, 'gi'), ' ').replace(/\s{2,}/g, ' ').trim();
    if (t2 === text) break;
    text = t2;
  }
  const stack = openWraps(text);
  if (!stack.length) return { text, reopen: '' };
  return { text: text + stack.slice().reverse().map((n) => `</${n}>`).join(''), reopen: stack.map((n) => `<${n}>`).join('') };
}

/** True if a chunk has words or an inline sound tag (a lone `</whisper>` is not worth a request). */
export function hasSpeakable(text) {
  const t = String(text || '');
  if (new RegExp(`\\[(?:${I})\\]`, 'i').test(t)) return true;
  return /[\p{L}\p{N}]/u.test(t.replace(new RegExp(`</?(?:${W})>`, 'gi'), ''));
}
