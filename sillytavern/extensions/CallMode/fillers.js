// callmode 2026-10-31: bridging fillers (not inserted into chat)
const FILLERS = {
  de: ['Hmm...', 'Mhm.', 'Oh?', 'Na?', 'Ach so.', 'Heh.', 'Also...', 'Hmm, moment.'],
  en: ['Hmm...', 'Mhm.', 'Oh?', 'Well...', 'Heh.', 'Alright...', 'Hmm.', 'Oh—'],
};

export function createFillers({ speak, delayMs = 600, enabled = true, log } = {}) {
  let timer = 0;
  let last = '';
  let playing = false;
  let cache = new Map(); // voice|lang|text -> blob
  let voice = 'eve';
  let lang = 'en';
  let aborted = false;

  function L(e, d) { try { log && log(e, d); } catch (x) {} }

  function setOpts(o = {}) {
    if (o.delayMs != null) delayMs = Math.min(3000, Math.max(200, Number(o.delayMs) || 600));
    if (o.enabled != null) enabled = !!o.enabled;
    if (o.voice) voice = o.voice;
    if (o.lang) lang = o.lang === 'de' ? 'de' : 'en';
  }

  function pick() {
    const list = FILLERS[lang] || FILLERS.en;
    let choice = list[Math.floor(Math.random() * list.length)];
    if (list.length > 1) {
      let guard = 0;
      while (choice === last && guard++ < 8) choice = list[Math.floor(Math.random() * list.length)];
    }
    last = choice;
    return choice;
  }

  async function ensureBlob(text) {
    const key = voice + '|' + lang + '|' + text;
    if (cache.has(key)) return cache.get(key);
    if (typeof speak !== 'function') return null;
    const blob = await speak(text, voice);
    if (blob) cache.set(key, blob);
    return blob;
  }

  function arm(onPlay) {
    cancel();
    aborted = false;
    if (!enabled) return;
    timer = setTimeout(async () => {
      if (aborted) return;
      const text = pick();
      L('filler_play', { text, delayMs });
      playing = true;
      try {
        const blob = await ensureBlob(text);
        if (aborted || !blob) { playing = false; return; }
        if (localStorage.getItem('callmode_dry_run') === '1') { playing = false; try { onPlay && onPlay(text, true); } catch (e) {} return; }
        const url = URL.createObjectURL(blob);
        const a = new Audio(url);
        a.onended = () => { URL.revokeObjectURL(url); playing = false; };
        a.onerror = () => { URL.revokeObjectURL(url); playing = false; };
        window.__cmFillerAudio = a;
        await a.play().catch(() => {});
        try { onPlay && onPlay(text, false); } catch (e) {}
      } catch (e) { playing = false; }
    }, delayMs);
  }

  function cancel() {
    aborted = true;
    if (timer) { clearTimeout(timer); timer = 0; }
    try { if (window.__cmFillerAudio) { window.__cmFillerAudio.pause(); window.__cmFillerAudio.src = ''; } } catch (e) {}
    window.__cmFillerAudio = null;
    playing = false;
  }

  async function precache(v, lg) {
    voice = v || voice;
    lang = lg === 'de' ? 'de' : 'en';
    const list = (FILLERS[lang] || FILLERS.en).slice(0, 4);
    for (const t of list) {
      try { await ensureBlob(t); } catch (e) {}
    }
  }

  return { arm, cancel, setOpts, precache, isPlaying: () => playing };
}
