// STT Router (LocalTale pack): uses the Speech Recognition "KoboldCpp" provider path.
// FULLY LOCAL mode: lt_local_tts.py refreshes user/files/grok_stt.json every 60 s with local=true -> KoboldCpp Whisper on port 5001 (also on iOS).
// Optional cloud mode: a Grok STT proxy may write the same flag with local=false (port 7861). The flag file name is kept for compatibility.
// Not fresh (normal bats) -> no hook effect, and the previous provider (e.g. Browser) is restored.
const FLAG = '/user/files/grok_stt.json';
async function flag() { try { const r = await fetch(FLAG + '?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return null; const j = await r.json(); return j.on && Date.now() - j.ts < 180000 ? j : null; } catch { return null; } }
const orig = window.fetch.bind(window);
window.fetch = async function (url, opts) {
  if (String(url).includes('/api/backends/kobold/transcribe-audio') && opts && opts.body instanceof FormData) {
    const f = await flag();
    if (f) { const lang = String(opts.body.get('language') || f.lang || 'de'); opts.body.set('server', `http://127.0.0.1:${f.port || 7861}/?lang=${encodeURIComponent(lang)}`); }
  }
  return orig(url, opts);
};
(async () => {
  const ctx = SillyTavern.getContext(); const es = ctx.extensionSettings; es.grok_stt = es.grok_stt || {}; const g = es.grok_stt;
  let sel; for (let i = 0; i < 60 && !((sel = document.getElementById('speech_recognition_provider')) && [...sel.options].some(o => o.value === 'KoboldCpp')); i++) await new Promise(r => setTimeout(r, 500));
  if (!sel) return;
  const f = await flag(); const cur = (es.speech_recognition || {}).currentProvider;
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (f && f.local) { if (cur !== 'KoboldCpp') { g.prev = (cur && cur !== 'KoboldCpp') ? cur : (g.prev || 'Browser'); g.switched = true; $(sel).val('KoboldCpp').trigger('change'); } toastr.info('Voice input: local Whisper (KoboldCpp, no cloud)', '', { timeOut: 2500 }); ctx.saveSettingsDebounced(); return; }
  if (f && IOS) { if (cur === 'KoboldCpp') { $(sel).val(g.prev && g.prev !== 'KoboldCpp' ? g.prev : 'Browser').trigger('change'); } toastr.info('Voice input: Browser (Grok STT not used on iPhone/iPad)', '', { timeOut: 2500 }); return; }
  if (f && cur !== 'KoboldCpp') { g.prev = cur || 'Browser'; g.switched = true; $(sel).val('KoboldCpp').trigger('change'); toastr.info(f.local ? 'Voice input: local Whisper (KoboldCpp)' : 'Voice input: Grok speech-to-text', '', { timeOut: 2500 }); }
  else if (!f && g.switched && cur === 'KoboldCpp') { $(sel).val(g.prev || 'Browser').trigger('change'); g.switched = false; }
  ctx.saveSettingsDebounced();
})();
