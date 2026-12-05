// callmode 2026-11-15: early-chunk streaming TTS; tiny first chunk ASAP; onIdle only after flushTail (BT half-duplex)
// 2026-11-15 interrupt: abort() kills in-flight fetch + current audio at once; stale fetches can never play after abort/reset.
// 2026-11-15 tags: keeps official Grok Voice tags (<whisper>, [breath]...), converts {curly} tags, never cuts inside a tag.
import { stripNonSpeechMarkup, convertCurlyStreaming, safeCut, closeForSend, hasSpeakable } from './tts_tags.js?v=20261115ti';

const SENT_END = /[.!?\u2026]["\u201d\u2019')*]?$/;
const CLAUSE = /[,;:\u2014\u2013\-]["\u201d\u2019']?$/;
const TRAIL_TAGS = /(\s*(<\/[a-z-]+>|\[[a-z-]+\]))+$/i;
const endsSentence = (s) => SENT_END.test(s.replace(TRAIL_TAGS, '').trimEnd());

export function createStreamTts({ getVoice, dryRun = false, minFirstChars = 24, hardFlushChars = 56, log } = {}) {
  let buf = '';
  let firstSent = false;
  let queue = [];
  let playing = false;
  let aborted = false;
  let audioEl = null;
  let firstAudioAt = 0;
  let streamEnded = false; // set by flushTail; gates onIdle so mic stays released during multi-chunk TTS
  let gen = 0; // bumps on abort/reset: results of older fetches are dropped
  let fetchCtl = null;
  let cancelPlay = null;
  let carry = ''; // reopen prefix for wrapping tags split across chunks
  let curly = { open: [] };
  const listeners = { onFirstAudio: null, onIdle: null, onStatus: null };

  function L(event, detail) {
    try { log && log(event, detail); } catch (e) {}
  }

  function setOpts(o = {}) {
    if (o.minFirstChars != null) minFirstChars = Math.min(120, Math.max(16, Number(o.minFirstChars) || 24));
    if (o.hardFlushChars != null) hardFlushChars = Math.min(220, Math.max(40, Number(o.hardFlushChars) || 56));
    if (o.dryRun != null) dryRun = !!o.dryRun;
  }

  function findBreak(text, minChars, hard) {
    if (text.length < minChars && text.length < hard) return -1;
    // sentence end preferred if within window
    for (let i = Math.min(text.length - 1, hard); i >= Math.min(minChars, text.length) - 1 && i >= 0; i--) {
      const slice = text.slice(0, i + 1).trimEnd();
      if (endsSentence(slice)) return safeCut(text, i + 1);
    }
    if (text.length >= minChars) {
      for (let i = Math.min(text.length - 1, hard); i >= minChars - 1; i--) {
        const slice = text.slice(0, i + 1).trimEnd();
        if (CLAUSE.test(slice)) return safeCut(text, i + 1);
      }
    }
    if (text.length >= hard) {
      // word boundary at/before hard
      let i = Math.min(hard, text.length);
      while (i > minChars && text[i - 1] && !/\s/.test(text[i - 1])) i--;
      if (i <= minChars) i = Math.min(hard, text.length);
      return safeCut(text, i);
    }
    return -1;
  }

  /** Tiny first cut: punct if present, else word-boundary once minFirstChars is reachable. */
  function findFirstCut(text) {
    const hard = Math.max(hardFlushChars, minFirstChars + 8);
    const via = findBreak(text, Math.min(minFirstChars, 18), hard);
    if (via > 0) return via;
    if (text.length < minFirstChars) return -1;
    // Word-boundary fallback — do not wait for hardFlushChars on the opening chunk
    let cut = text.length;
    while (cut > minFirstChars && text[cut - 1] && !/\s/.test(text[cut - 1])) cut--;
    if (cut < minFirstChars) {
      if (text.length >= hard) return safeCut(text, Math.min(hard, text.length));
      return -1; // still mid-first-word growth
    }
    return safeCut(text, cut);
  }

  function pushChunk(text, meta = {}) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const sent = closeForSend(carry + text);
    carry = sent.reopen;
    if (!hasSpeakable(sent.text)) { L('tts_skip_markup', { preview: sent.text.slice(0, 40) }); return; }
    queue.push({ text: sent.text, meta });
    L('tts_enqueue', { n: sent.text.length, first: !!meta.first, preview: sent.text.slice(0, 40) });
    pump();
  }

  async function fetchAudio(text, signal) {
    const ctx = SillyTavern.getContext();
    let voice = 'eve';
    try {
      if (typeof getVoice === 'function') voice = await getVoice(text);
      else if (window.voiceCastResolve) {
        const r = await window.voiceCastResolve(text);
        voice = (r && r.voice) || voice;
      }
    } catch (e) {}
    const t0 = Date.now();
    const r = await fetch('/api/openai/custom/generate-voice', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, ctx.getRequestHeaders()),
      body: JSON.stringify({ input: text, voice }),
      signal,
    });
    if (!r.ok) throw new Error('TTS HTTP ' + r.status);
    const blob = await r.blob();
    L('tts_fetched', { ms: Date.now() - t0, bytes: blob.size, voice, n: text.length });
    return { blob, voice, ms: Date.now() - t0 };
  }

  async function pump() {
    if (playing || aborted) return;
    const item = queue.shift();
    // Only true-idle after flushTail (gen ended). Empty queue mid-stream must NOT re-arm the mic (BT HFP).
    if (!item) {
      if (streamEnded) {
        try { listeners.onIdle && listeners.onIdle(); } catch (e) {}
      }
      return;
    }
    const my = gen;
    playing = true;
    try { listeners.onStatus && listeners.onStatus('Speaking'); } catch (e) {}
    try {
      fetchCtl = typeof AbortController === 'function' ? new AbortController() : null;
      const { blob } = await fetchAudio(item.text, fetchCtl ? fetchCtl.signal : undefined);
      if (my !== gen || aborted) return; // interrupted while fetching: never play
      if (dryRun || localStorage.getItem('callmode_dry_run') === '1') {
        if (!firstAudioAt) { firstAudioAt = Date.now(); L('first_audio_dry', { n: item.text.length }); try { listeners.onFirstAudio && listeners.onFirstAudio(); } catch (e) {} }
        playing = false;
        return pump();
      }
      const url = URL.createObjectURL(blob);
      await new Promise((res, rej) => {
        cancelPlay = () => { try { URL.revokeObjectURL(url); } catch (e) {} res(); };
        audioEl = new Audio(url);
        audioEl.onended = () => { URL.revokeObjectURL(url); res(); };
        audioEl.onerror = () => { URL.revokeObjectURL(url); rej(new Error('audio play failed')); };
        audioEl.play().then(() => {
          if (my !== gen) return;
          if (!firstAudioAt) { firstAudioAt = Date.now(); L('first_audio', { n: item.text.length }); try { listeners.onFirstAudio && listeners.onFirstAudio(); } catch (e) {} }
        }).catch(rej);
      });
    } catch (e) {
      if (my !== gen) return;
      L('tts_error', { err: String(e && e.message || e) });
    }
    if (my !== gen) return;
    cancelPlay = null;
    fetchCtl = null;
    playing = false;
    audioEl = null;
    if (!aborted) pump();
  }

  function feed(delta) {
    if (aborted) return;
    // keep official speech tags; strip other markup; convert {curly} tags as they complete
    buf = convertCurlyStreaming(stripNonSpeechMarkup(buf + String(delta || '')), curly);
    const clean = buf;
    if (!firstSent) {
      const cut = findFirstCut(clean);
      if (cut > 0) {
        const chunk = clean.slice(0, cut);
        buf = clean.slice(cut);
        firstSent = true;
        L('first_chunk', { n: chunk.length });
        pushChunk(chunk, { first: true });
      }
      return;
    }
    // subsequent: flush on sentence end (longer natural chunks)
    const m = clean.match(/^([\s\S]*?[.!?\u2026]["\u201d\u2019']?)([\s\S]*)$/);
    const sc = m ? safeCut(clean, m[1].length) : -1;
    if (m && sc === m[1].length && m[1].trim().length >= 12) {
      pushChunk(m[1], { first: false });
      buf = m[2] || '';
    } else if (clean.length >= hardFlushChars * 1.8) {
      const cut = findBreak(clean, Math.floor(hardFlushChars * 0.8), Math.floor(hardFlushChars * 2.2));
      if (cut > 0) {
        pushChunk(clean.slice(0, cut), { first: false });
        buf = clean.slice(cut);
      }
    }
  }

  function flushTail() {
    if (aborted) { streamEnded = true; return; }
    const t = stripNonSpeechMarkup(buf).replace(/\{[^{}]*$/, '').trim();
    buf = '';
    streamEnded = true;
    if (t) {
      if (!firstSent) { firstSent = true; L('first_chunk', { n: t.length, tail: true }); }
      pushChunk(t, { first: !queue.length && !playing });
      if (!playing && !queue.length) { try { listeners.onIdle && listeners.onIdle(); } catch (e) {} }
    } else if (!playing && !queue.length) {
      // empty reply: still signal idle so CallMode can re-arm mic
      try { listeners.onIdle && listeners.onIdle(); } catch (e) {}
    }
  }

  /** Stop at once: in-flight fetch, current audio, queued chunks. Safe to call repeatedly. */
  function abort() {
    aborted = true;
    gen++;
    queue = [];
    buf = '';
    carry = '';
    curly = { open: [] };
    streamEnded = true;
    try { fetchCtl && fetchCtl.abort(); } catch (e) {}
    fetchCtl = null;
    try { if (audioEl) { audioEl.onended = null; audioEl.onerror = null; audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load && audioEl.load(); } } catch (e) {}
    try { cancelPlay && cancelPlay(); } catch (e) {}
    cancelPlay = null;
    audioEl = null;
    playing = false;
  }

  function reset() {
    abort();
    aborted = false;
    firstSent = false;
    firstAudioAt = 0;
    streamEnded = false;
  }

  return {
    feed, flushTail, abort, stop: abort, reset, setOpts,
    on(ev, fn) { listeners[ev] = fn; },
    hasFirstChunk: () => firstSent,
    isBusy: () => !aborted && (playing || queue.length > 0),
    isAborted: () => aborted,
    getFirstAudioAt: () => firstAudioAt,
  };
}
