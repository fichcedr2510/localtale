// Call Mode (LocalTale pack, MIT): docked call panel + same-path STT + PCM pre-roll
// callmode 2026-11-15: tap/space to interrupt (stops TTS + queued chunks, optional stop-generation, re-arms half-duplex mic) + Short replies preset
(async function () {
  if (window.__callModeLoaded) return; window.__callModeLoaded = true;
  const BASE = (() => { try { return new URL('.', import.meta.url).href; } catch { return '/scripts/extensions/third-party/CallMode/'; } })();
  const { createVad } = await import(BASE + 'vad.js?v=20261106bt');
  const { createStreamTts } = await import(BASE + 'stream_tts.js?v=20261115ti');
  const { createFillers } = await import(BASE + 'fillers.js?v=20261031');

  const LS = 'callmode_v1';
  const defaults = await (async () => {
    try { return await (await fetch(BASE + 'config_defaults.json?t=' + Date.now(), { cache: 'no-store' })).json(); } catch { return {}; }
  })();
  const load = () => Object.assign({
    silenceMs: 800, sensitivity: 0.45, holdToTalk: false, halfDuplex: true,
    minFirstChars: 24, hardFlushChars: 56,
    fillersEnabled: true, fillerDelayMs: 600, dryRun: false, lang: 'de',
    echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    deviceId: '', minSpeechMs: 400, preRollMs: 300,
    interruptStopsGen: true, spaceInterrupt: true, shortTurns: false, shortMaxTokens: 120,
  }, defaults, JSON.parse(localStorage.getItem(LS) || '{}'));
  const save = (o) => localStorage.setItem(LS, JSON.stringify(o));
  let cfg = load();
  // Migrate stale first-chunk thresholds (pre-2026-11-06fc) so tiny first audio works again
  if (Number(cfg.minFirstChars) > 40) cfg.minFirstChars = 24;
  if (Number(cfg.hardFlushChars) > 80) cfg.hardFlushChars = 56;
  cfg.minFirstChars = Math.min(120, Math.max(16, Number(cfg.minFirstChars) || 24));
  cfg.hardFlushChars = Math.min(220, Math.max(40, Number(cfg.hardFlushChars) || 56));
  if (localStorage.getItem('callmode_dry_run') === '1') cfg.dryRun = true;
  const clampShort = (n) => Math.min(400, Math.max(40, Number(n) || 120));
  cfg.shortMaxTokens = clampShort(cfg.shortMaxTokens);

  window.callModeLog = window.callModeLog || [];
  const log = (event, detail) => {
    const row = { t: Date.now(), event, detail: detail || null };
    window.callModeLog.push(row);
    if (window.callModeLog.length > 500) window.callModeLog.splice(0, window.callModeLog.length - 500);
    try { console.debug('[CallMode]', event, detail || ''); } catch (e) {}
  };

  const isIOS = () => { try { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); } catch { return false; } };
  const ctx = () => SillyTavern.getContext();
  const charInfo = () => {
    try {
      const c = ctx(); const ch = c.characters && c.characters[c.characterId];
      if (!ch) return { name: 'Character', avatar: '' };
      return { name: ch.name || 'Character', avatar: ch.avatar ? ('/characters/' + ch.avatar) : '' };
    } catch { return { name: 'Character', avatar: '' }; }
  };
  const sttLang = () => {
    if (cfg.lang === 'en') return 'en';
    if (cfg.lang === 'de') return 'de';
    return 'de'; // default German (matches Grok STT bat)
  };

  let active = false, muted = false;
  Object.defineProperty(window, '__callModeActive', { get() { return !!active; }, configurable: true });
  let callStartedAt = 0, timerIv = 0;
  let vad = null, tts = null, fillers = null;
  let streamPoll = 0, lastMesLen = 0, prevAutoImg = null, turnBusy = false;
  // turnBusy setter also drives the big interrupt button
  function setBusy(b) {
    turnBusy = !!b;
    try { document.getElementById('cm_dock')?.classList.toggle('cm_busy', turnBusy); } catch (e) {}
  }
  let settingsOpen = false;
  let turnSeq = 0, capArmed = false, lastInterruptAt = 0;
  let iosRec = null, iosResult = '';

  function setStatus(s) {
    const el = document.getElementById('cm_status');
    if (el) el.textContent = s;
  }

  function setLevel(rms) {
    const ring = document.getElementById('cm_ring');
    if (!ring) return;
    const hot = rms > 0.035;
    ring.classList.toggle('cm_hot', hot);
  }

  async function grokSttFlag() {
    try {
      const r = await fetch('/user/files/grok_stt.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return null;
      const j = await r.json();
      return j && j.on && Date.now() - j.ts < 180000 ? j : null;
    } catch { return null; }
  }

  /** Same path as Extension-Speech-Recognition koboldcpp.js + GrokSTT fetch hook. */
  async function sttViaKoboldPath(blob, flag, attempt = 1) {
    const c = ctx();
    const lang = (flag && flag.lang) || sttLang();
    const port = (flag && flag.port) || 7861;
    // GrokSTT rewrites `server` when flag is fresh; still set a sensible default
    const server = `http://127.0.0.1:${port}/?lang=${encodeURIComponent(lang)}`;
    const fd = new FormData();
    const mime = blob.type || 'audio/wav';
    const name = mime.includes('webm') ? 'record.webm' : 'record.wav';
    fd.append('avatar', blob, name);
    fd.append('language', lang);
    fd.append('server', server);

    const t0 = Date.now();
    setStatus('Sending audio…');
    let r, text = '', err = '';
    try {
      r = await fetch('/api/backends/kobold/transcribe-audio', {
        method: 'POST',
        headers: c.getRequestHeaders({ omitContentType: true }),
        body: fd,
      });
      const raw = await r.text();
      let j = {};
      try { j = JSON.parse(raw); } catch { j = { text: raw }; }
      text = String(j.text || '').trim();
      if (!r.ok) err = raw.slice(0, 200) || ('HTTP ' + r.status);
    } catch (e) {
      err = String(e && e.message || e);
    }
    const detail = {
      attempt, ms: Date.now() - t0, via: 'kobold-transcribe',
      bytes: blob.size, mime, lang, status: r ? r.status : 0,
      error: err || null, transcript: text.slice(0, 200), n: text.length,
    };
    log('stt_attempt', detail);
    if (!err && text) {
      log('stt_done', detail);
      return text;
    }
    if (attempt < 2) {
      await new Promise(res => setTimeout(res, 350));
      return sttViaKoboldPath(blob, flag, attempt + 1);
    }
    throw new Error(err || 'empty transcript');
  }

  async function transcribe(blob, meta) {
    const flag = await grokSttFlag();
    if (!flag) {
      toastr.warning('Speech input not active. Start the stack with "LocalTale Start (local)".', '', { timeOut: 6000 });
      log('stt_no_flag', {});
      throw new Error('no-grok-stt-flag');
    }
    // Skip near-silent / too-short without error toast
    if (!blob || blob.size < 1500 || (meta && meta.durationMs < 350)) {
      log('stt_skip_silent', { bytes: blob && blob.size, meta });
      setStatus('Listening (clip too short)');
      return '';
    }
    return sttViaKoboldPath(blob, flag);
  }

  async function ttsFetchBlob(text, voice) {
    const c = ctx();
    let v = voice || 'eve';
    try {
      if (window.voiceCastResolve) {
        const r = await window.voiceCastResolve(text);
        if (r && r.voice) v = r.voice;
      }
    } catch (e) {}
    const r = await fetch('/api/openai/custom/generate-voice', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, c.getRequestHeaders()),
      body: JSON.stringify({ input: text, voice: v }),
    });
    if (!r.ok) throw new Error('TTS ' + r.status);
    return r.blob();
  }

  function stopGeneration() {
    try {
      const c = ctx();
      if (typeof c.stopGeneration === 'function') { c.stopGeneration(); return; }
    } catch (e) {}
    try { if (window.jQuery) $('#mes_stop').trigger('click'); else document.getElementById('mes_stop')?.click(); } catch (e) {}
  }

  /** Stop ST's own TTS player too, in case auto-TTS speaks alongside the call. */
  function stopCoreTts() {
    try {
      const btn = document.getElementById('tts_media_control');
      const a = document.getElementById('tts_audio');
      if (btn && /fa-stop-circle/.test(btn.className)) btn.click();
      else if (a && !a.paused) a.pause();
    } catch (e) {}
  }

  /**
   * Interrupt the AI turn now (tap, space or voice barge-in).
   * Stops audio + queued chunks, optionally stops generation, then re-arms the mic.
   * armMic() starts inside the tap handler, so iOS Safari treats it as a user gesture.
   */
  function interrupt(source) {
    if (!active) return false;
    const now = Date.now();
    if (source === 'tap' && now - lastInterruptAt < 350) return true; // pointerdown + click double fire
    const speaking = !!(tts && tts.isBusy && tts.isBusy());
    if (!turnBusy && !speaking) return false;
    lastInterruptAt = now;
    turnSeq++; // invalidates onIdle / onEnd of the interrupted turn
    capArmed = false;
    const stopGen = cfg.interruptStopsGen !== false;
    log('interrupt', { source: source || 'tap', speaking, stopGen });
    try { fillers && fillers.cancel(); } catch (e) {}
    try { tts && tts.abort(); } catch (e) {}
    stopCoreTts();
    if (stopGen) stopGeneration();
    if (streamPoll) { clearInterval(streamPoll); streamPoll = 0; }
    setBusy(false);
    setStatus(muted ? 'Muted' : (cfg.holdToTalk ? 'Hold to talk' : 'Your turn — speak'));
    if (active && !muted && !cfg.holdToTalk) {
      const open = !!(vad && vad.getStream && vad.getStream());
      if (cfg.halfDuplex || !open) armMic('interrupt_' + (source || 'tap')).catch(() => {});
    }
    return true;
  }
  window.callModeInterrupt = interrupt;

  function bargeIn() {
    if (!active || !turnBusy) return;
    log('barge_in', {});
    interrupt('voice');
  }

  // --- Short replies preset: prompt hint + max-token cap for the next call reply only
  const SHORT_KEY = 'callmode_short';
  const SHORT_TEXT = '[Live phone call: answer like spoken conversation. 1-3 short sentences (under ~50 words), mostly direct speech, minimal narration, no lists or recaps. Stop where the user can answer.]';
  function applyShortPrompt() {
    try {
      const c = ctx();
      // position 1 = IN_CHAT, depth 0, role 0 = SYSTEM (must be a number)
      if (typeof c.setExtensionPrompt === 'function') c.setExtensionPrompt(SHORT_KEY, active && cfg.shortTurns ? SHORT_TEXT : '', 1, 0, false, 0);
    } catch (e) { log('short_prompt_error', { err: String(e && e.message || e) }); }
  }
  function capTokens(obj, keys) {
    if (!capArmed || !active || !cfg.shortTurns || !obj) return;
    capArmed = false;
    const cap = clampShort(cfg.shortMaxTokens);
    const done = {};
    for (const k of keys) {
      if (typeof obj[k] === 'number' && obj[k] > cap) { done[k] = [obj[k], cap]; obj[k] = cap; }
    }
    log('short_cap', done);
  }
  try {
    const c = ctx();
    const es = c.eventSource, et = c.event_types || c.eventTypes;
    if (es && et && !window.__cmShortHooks) {
      window.__cmShortHooks = true;
      if (et.TEXT_COMPLETION_SETTINGS_READY) es.on(et.TEXT_COMPLETION_SETTINGS_READY, (p) => capTokens(p, ['max_new_tokens', 'max_tokens', 'max_length', 'n_predict', 'num_predict']));
      if (et.CHAT_COMPLETION_SETTINGS_READY) es.on(et.CHAT_COMPLETION_SETTINGS_READY, (d) => capTokens(d, ['max_tokens', 'max_completion_tokens']));
    }
  } catch (e) {}

  // Space = interrupt while the AI talks (desktop). Ignored while typing in a field.
  window.callModeInterruptKey = () => (cfg.spaceInterrupt !== false ? interrupt('space') : false);
  if (!window.__cmSpaceHook) {
    window.__cmSpaceHook = true;
    document.addEventListener('keydown', (e) => {
      try {
        if (e.code !== 'Space' && e.key !== ' ') return;
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
        if (window.callModeInterruptKey && window.callModeInterruptKey()) { e.preventDefault(); e.stopPropagation(); }
      } catch (x) {}
    }, true);
  }

  async function sendUserAndStream(text) {
    setBusy(true);
    setStatus('Thinking…');
    log('gen_start', { n: text.length });
    const c = ctx();
    const myTurn = ++turnSeq;
    try { tts && tts.abort(); } catch (e) {}
    tts = createStreamTts({
      dryRun: !!cfg.dryRun,
      minFirstChars: cfg.minFirstChars,
      hardFlushChars: cfg.hardFlushChars,
      log: (e, d) => log(e, d),
      getVoice: async (chunk) => {
        try {
          if (window.voiceCastResolve) {
            const r = await window.voiceCastResolve(chunk);
            return (r && r.voice) || 'eve';
          }
        } catch (e) {}
        return 'eve';
      },
    });
    const myTts = tts;
    tts.on('onFirstAudio', () => { if (myTurn !== turnSeq) return; try { fillers && fillers.cancel(); } catch (e) {} setStatus('Speaking'); });
    tts.on('onIdle', () => {
      // stream_tts only fires this after flushTail + queue drained (not between chunks)
      if (myTurn !== turnSeq) return; // interrupted / superseded turn: interrupt() already re-armed
      if (myTts.isBusy && myTts.isBusy()) return;
      setBusy(false);
      setStatus(muted ? 'Muted' : (cfg.holdToTalk ? 'Hold to talk' : 'Listening'));
      log('turn_idle', {});
      if (cfg.halfDuplex && active && !muted && !cfg.holdToTalk) {
        armMic('after_tts').catch(() => {});
      }
    });
    tts.on('onStatus', (s) => { if (myTurn === turnSeq) setStatus(s); });

    fillers = createFillers({
      delayMs: cfg.fillerDelayMs,
      enabled: cfg.fillersEnabled,
      log: (e, d) => log(e, d),
      speak: async (t, voice) => ttsFetchBlob(t, voice),
    });
    fillers.setOpts({ enabled: cfg.fillersEnabled, delayMs: cfg.fillerDelayMs, lang: sttLang() });
    fillers.arm();

    lastMesLen = 0;
    const chatLenBefore = (c.chat || []).length;
    const watch = () => {
      if (myTurn !== turnSeq) return;
      try {
        const chat = ctx().chat || [];
        const m = chat[chat.length - 1];
        if (!m || m.is_user || chat.length < chatLenBefore) return;
        let mes = String(m.mes || '');
        try {
          const dom = document.querySelector('#chat .last_mes .mes_text');
          if (dom) {
            const t = dom.innerText || dom.textContent || '';
            if (t && t.length > mes.length) mes = t;
          }
        } catch (e) {}
        if (mes.length > lastMesLen) {
          myTts.feed(mes.slice(lastMesLen));
          lastMesLen = mes.length;
          if (myTts.hasFirstChunk()) { try { fillers.cancel(); } catch (e) {} }
        }
      } catch (e) {}
    };
    streamPoll = setInterval(watch, 120);
    try {
      if (c.eventSource && c.event_types) {
        let ended = false;
        const onEnd = () => {
          if (ended) return; ended = true;
          try { c.eventSource.removeListener && c.eventSource.removeListener(c.event_types.GENERATION_ENDED, onEnd); } catch (e) {}
          try { c.event_types.GENERATION_STOPPED && c.eventSource.removeListener && c.eventSource.removeListener(c.event_types.GENERATION_STOPPED, onEnd); } catch (e) {}
          if (myTurn !== turnSeq) { log('gen_ended_stale', {}); return; }
          clearInterval(streamPoll); streamPoll = 0;
          watch();
          try { myTts.flushTail(); } catch (e) {}
          log('gen_ended', {});
        };
        if (c.eventSource.on) {
          c.eventSource.on(c.event_types.GENERATION_ENDED, onEnd);
          if (c.event_types.GENERATION_STOPPED) c.eventSource.on(c.event_types.GENERATION_STOPPED, onEnd);
        }
      }
    } catch (e) {}

    capArmed = !!cfg.shortTurns;
    try {
      const ta = document.getElementById('send_textarea');
      if (ta) {
        ta.value = text;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        if (window.jQuery) $('#send_but').trigger('click');
        else document.getElementById('send_but')?.click();
      } else {
        await c.executeSlashCommandsWithOptions('/send ' + JSON.stringify(text));
      }
    } catch (e) {
      log('send_error', { err: String(e && e.message || e) });
      toastr.warning('Call Mode could not send the message.', '', { timeOut: 3000 });
      setBusy(false);
      setStatus(cfg.holdToTalk ? 'Hold to talk' : 'Listening');
      if (cfg.halfDuplex && active && !muted && !cfg.holdToTalk) {
        armMic('send_error').catch(() => {});
      }
    }
  }

  function startIosBrowserRec() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) throw new Error('No browser speech recognition');
    iosResult = '';
    iosRec = new SR();
    iosRec.lang = sttLang() === 'en' ? 'en-US' : 'de-DE';
    iosRec.interimResults = true;
    iosRec.continuous = true;
    iosRec.onresult = (ev) => {
      let t = '';
      for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript;
      iosResult = String(t || '').trim();
    };
    iosRec.onerror = () => {};
    iosRec.start();
  }
  function stopIosBrowserRec() {
    try { iosRec && iosRec.stop(); } catch (e) {}
    iosRec = null;
    return iosResult;
  }

  async function onSpeechStart() {
    if (!active || muted || turnBusy) { if (turnBusy) bargeIn(); return; }
    setStatus('Listening…');
    log('speech_start', {});
    if (isIOS() && !window.__cmSttLocal) {
      try { startIosBrowserRec(); } catch (e) { log('rec_error', { err: String(e) }); }
    }
  }

  async function onSpeechEnd(blob, meta) {
    if (!active || muted) return;
    log('speech_end', meta || {});
    // Release getUserMedia ASAP so BT headphones leave Hands-Free/HFP during STT+TTS
    if (cfg.halfDuplex) {
      try { await releaseMic('after_utterance'); } catch (e) {}
    }
    setStatus('Recognizing…');
    try {
      let text = '';
      if (isIOS() && !window.__cmSttLocal) {
        text = stopIosBrowserRec();
        log('stt_done', { via: 'browser-ios', n: text.length });
      } else {
        text = await transcribe(blob, meta);
      }
      if (!text) {
        setStatus(cfg.holdToTalk ? 'Hold to talk' : 'Listening');
        if (cfg.halfDuplex && active && !muted) {
          if (cfg.holdToTalk) { /* next hold-down re-arms */ }
          else { try { await armMic('stt_empty'); } catch (e) {} }
        }
        return; // silent skip — no error toast
      }
      setStatus('Recognized: ' + (text.length > 48 ? text.slice(0, 48) + '…' : text));
      await sendUserAndStream(text);
    } catch (e) {
      const msg = String(e && e.message || e);
      log('stt_error', { err: msg });
      if (msg === 'no-grok-stt-flag') {
        setStatus('Failed: start the stack (LocalTale Start)');
      } else {
        setStatus('Failed: ' + msg.slice(0, 40));
        toastr.warning('Speech recognition failed. Use the local Whisper (LocalTale Start); avoid Browser STT.', '', { timeOut: 4000 });
      }
      if (cfg.halfDuplex && active && !muted && !cfg.holdToTalk) {
        try { await armMic('stt_error'); } catch (x) {}
      }
      setTimeout(() => {
        if (active && !turnBusy) setStatus(cfg.holdToTalk ? 'Hold to talk' : 'Listening');
      }, 2500);
    }
  }

  function suspendImages() {
    try {
      if (window.sceneViewAuto) {
        prevAutoImg = !!window.sceneViewAuto.on;
        if (prevAutoImg) window.sceneViewAuto.set(false);
      }
    } catch (e) { prevAutoImg = null; }
    try { window.__sbHoldAutoImg = true; } catch (e) {}
  }
  function restoreImages() {
    try { window.__sbHoldAutoImg = false; } catch (e) {}
    try { if (prevAutoImg != null && window.sceneViewAuto) window.sceneViewAuto.set(!!prevAutoImg); } catch (e) {}
    prevAutoImg = null;
  }

  function paintTimer() {
    const el = document.getElementById('cm_timer');
    if (!el || !callStartedAt) return;
    const s = Math.floor((Date.now() - callStartedAt) / 1000);
    el.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function ensureButton() {
    let btn = document.getElementById('cm_btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'cm_btn'; btn.type = 'button'; btn.title = 'Call Mode'; btn.textContent = '📞';
      btn.setAttribute('aria-label', 'Call Mode');
      btn.addEventListener('click', () => { if (active) hangup(); else startCall(); });
    }
    const sendBut = document.getElementById('send_but');
    const form = document.getElementById('send_form') || document.getElementById('rightSendForm');
    const parent = (sendBut && sendBut.parentElement) || form || document.body;
    // Re-attach if UI rebuilt / button orphaned / wrong parent
    if (btn.parentElement !== parent) {
      if (sendBut && sendBut.parentElement === parent) parent.insertBefore(btn, sendBut);
      else parent.appendChild(btn);
    } else if (sendBut && sendBut.parentElement === parent && btn.nextSibling !== sendBut) {
      parent.insertBefore(btn, sendBut);
    }
    if (active) btn.classList.add('cm_on');
  }

  async function fillMicDevices(sel) {
    if (!sel) return;
    sel.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = ''; opt0.textContent = 'Default microphone';
    sel.appendChild(opt0);
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      for (const d of devices.filter(x => x.kind === 'audioinput')) {
        const o = document.createElement('option');
        o.value = d.deviceId;
        o.textContent = d.label || ('Mic ' + d.deviceId.slice(0, 6));
        if (cfg.deviceId && cfg.deviceId === d.deviceId) o.selected = true;
        sel.appendChild(o);
      }
    } catch (e) {}
  }

  function settingsHtml() {
    const sil = (cfg.silenceMs / 1000).toFixed(1);
    return `
      <h4>Call settings</h4>
      <label>Silence before end of speech <span class="cm_val" id="cm_sil_v">${sil} s</span></label>
      <input type="range" id="cm_sil" min="0.3" max="3.0" step="0.1" value="${sil}">
      <label>Mic sensitivity <span class="cm_val" id="cm_sens_v">${Number(cfg.sensitivity).toFixed(2)}</span></label>
      <input type="range" id="cm_sens" min="0" max="1" step="0.05" value="${cfg.sensitivity}">
      <label>Microphone</label>
      <select id="cm_mic"></select>
      <div class="cm_row"><input type="checkbox" id="cm_echo" ${cfg.echoCancellation ? 'checked' : ''}> Echo cancellation (can worsen BT headset audio — leave off)</div>
      <div class="cm_row"><input type="checkbox" id="cm_halfduplex" ${cfg.halfDuplex !== false ? 'checked' : ''}> Half-duplex mic (release while AI speaks — better BT headphone quality; turn off for voice barge-in)</div>
      <label>Min first TTS chunk <span class="cm_val" id="cm_min_v">${cfg.minFirstChars}</span></label>
      <input type="range" id="cm_min" min="16" max="120" step="2" value="${cfg.minFirstChars}">
      <label>Hard flush chars <span class="cm_val" id="cm_hard_v">${cfg.hardFlushChars}</span></label>
      <input type="range" id="cm_hard" min="40" max="200" step="4" value="${cfg.hardFlushChars}">
      <div class="cm_row"><input type="checkbox" id="cm_fill" ${cfg.fillersEnabled ? 'checked' : ''}> Bridging fillers</div>
      <label>Filler delay (ms) <span class="cm_val" id="cm_fdel_v">${cfg.fillerDelayMs}</span></label>
      <input type="range" id="cm_fdel" min="200" max="2000" step="50" value="${cfg.fillerDelayMs}">
      <div class="cm_row"><input type="checkbox" id="cm_dry" ${cfg.dryRun ? 'checked' : ''}> Dry-run (no audible playback)</div>
      <h4>Interrupt</h4>
      <div class="cm_row"><input type="checkbox" id="cm_istop" ${cfg.interruptStopsGen !== false ? 'checked' : ''}> Interrupt also stops the reply being written (off: text finishes silently)</div>
      <div class="cm_row"><input type="checkbox" id="cm_ispace" ${cfg.spaceInterrupt !== false ? 'checked' : ''}> Space bar interrupts while the AI speaks (desktop)</div>
      <h4>Short replies</h4>
      <div class="cm_row"><input type="checkbox" id="cm_shortc" ${cfg.shortTurns ? 'checked' : ''}> Short replies during calls (1-3 spoken sentences)</div>
      <label>Max reply tokens in short mode <span class="cm_val" id="cm_smax_v">${cfg.shortMaxTokens}</span></label>
      <input type="range" id="cm_smax" min="40" max="400" step="10" value="${cfg.shortMaxTokens}">
      <p class="cm_hint">STT uses the Speech Recognition provider (local Whisper in KoboldCpp in the fully local mode). Half-duplex closes the mic after you speak so Bluetooth leaves Hands-Free/HFP and TTS plays in music quality (push-to-talk style). Prefer a non-BT mic if you keep the mic open.</p>
    `;
  }

  function bindSettings(root) {
    const bind = (id, fn) => root.querySelector(id)?.addEventListener('input', fn);
    bind('#cm_sil', (e) => {
      cfg.silenceMs = Math.round(parseFloat(e.target.value) * 1000);
      root.querySelector('#cm_sil_v').textContent = (cfg.silenceMs / 1000).toFixed(1) + ' s';
      save(cfg); try { vad && vad.setSilenceMs(cfg.silenceMs); } catch (x) {}
    });
    bind('#cm_sens', (e) => {
      cfg.sensitivity = parseFloat(e.target.value);
      root.querySelector('#cm_sens_v').textContent = cfg.sensitivity.toFixed(2);
      save(cfg); try { vad && vad.setSensitivity(cfg.sensitivity); } catch (x) {}
    });
    bind('#cm_min', (e) => {
      cfg.minFirstChars = parseInt(e.target.value, 10);
      root.querySelector('#cm_min_v').textContent = String(cfg.minFirstChars);
      save(cfg); try { tts && tts.setOpts({ minFirstChars: cfg.minFirstChars }); } catch (x) {}
    });
    bind('#cm_hard', (e) => {
      cfg.hardFlushChars = parseInt(e.target.value, 10);
      root.querySelector('#cm_hard_v').textContent = String(cfg.hardFlushChars);
      save(cfg); try { tts && tts.setOpts({ hardFlushChars: cfg.hardFlushChars }); } catch (x) {}
    });
    bind('#cm_fdel', (e) => {
      cfg.fillerDelayMs = parseInt(e.target.value, 10);
      root.querySelector('#cm_fdel_v').textContent = String(cfg.fillerDelayMs);
      save(cfg);
    });
    root.querySelector('#cm_istop')?.addEventListener('change', (e) => { cfg.interruptStopsGen = !!e.target.checked; save(cfg); });
    root.querySelector('#cm_ispace')?.addEventListener('change', (e) => { cfg.spaceInterrupt = !!e.target.checked; save(cfg); });
    root.querySelector('#cm_shortc')?.addEventListener('change', (e) => {
      cfg.shortTurns = !!e.target.checked; save(cfg); applyShortPrompt();
      const b = document.getElementById('cm_short');
      if (b) { b.classList.toggle('cm_active', cfg.shortTurns); b.textContent = cfg.shortTurns ? 'Short: on' : 'Short: off'; }
    });
    bind('#cm_smax', (e) => {
      cfg.shortMaxTokens = clampShort(parseInt(e.target.value, 10));
      root.querySelector('#cm_smax_v').textContent = String(cfg.shortMaxTokens);
      save(cfg);
    });
    root.querySelector('#cm_fill')?.addEventListener('change', (e) => { cfg.fillersEnabled = !!e.target.checked; save(cfg); });
    root.querySelector('#cm_halfduplex')?.addEventListener('change', (e) => { cfg.halfDuplex = !!e.target.checked; save(cfg); toastr.info(cfg.halfDuplex ? 'Half-duplex ON: mic releases while AI speaks.' : 'Half-duplex OFF: mic stays open (voice barge-in).', '', { timeOut: 2500 }); });
    root.querySelector('#cm_dry')?.addEventListener('change', (e) => {
      cfg.dryRun = !!e.target.checked; save(cfg);
      try { localStorage.setItem('callmode_dry_run', cfg.dryRun ? '1' : '0'); } catch (x) {}
    });
    root.querySelector('#cm_echo')?.addEventListener('change', async (e) => {
      cfg.echoCancellation = !!e.target.checked;
      cfg.noiseSuppression = cfg.echoCancellation;
      cfg.autoGainControl = cfg.echoCancellation;
      save(cfg);
      toastr.info('Mic will re-open with new echo setting.', '', { timeOut: 2000 });
      try { await restartMic(); } catch (x) {}
    });
    const mic = root.querySelector('#cm_mic');
    fillMicDevices(mic);
    mic?.addEventListener('change', async (e) => {
      cfg.deviceId = e.target.value || '';
      save(cfg);
      try { await restartMic(); } catch (x) {}
    });
  }

  async function restartMic() {
    if (!active) return;
    try { vad && vad.stop(); } catch (e) {}
    vad = createVad({
      silenceMs: cfg.silenceMs,
      sensitivity: cfg.sensitivity,
      minSpeechMs: cfg.minSpeechMs,
      preRollMs: cfg.preRollMs,
      echoCancellation: cfg.echoCancellation,
      noiseSuppression: cfg.noiseSuppression,
      autoGainControl: cfg.autoGainControl,
      deviceId: cfg.deviceId,
      onSpeechStart: () => onSpeechStart(),
      onSpeechEnd: (blob, meta) => onSpeechEnd(blob, meta),
      onLevel: setLevel,
    });
    vad.setHoldMode(!!cfg.holdToTalk);
    await vad.start({
      echoCancellation: cfg.echoCancellation,
      noiseSuppression: cfg.noiseSuppression,
      autoGainControl: cfg.autoGainControl,
      deviceId: cfg.deviceId,
    });
  }


  async function releaseMic(reason) {
    let tracks = [];
    try { tracks = (vad && vad.getStream && vad.getStream()) ? vad.getStream().getTracks() : []; } catch (e) {}
    try { vad && vad.stop(); } catch (e) {}
    // Wait until tracks end (or short timeout) so Windows can leave BT Hands-Free/HFP before TTS
    try {
      if (tracks.length) {
        await Promise.race([
          Promise.all(tracks.map((t) => t.readyState === 'ended' ? Promise.resolve() : new Promise((r) => t.addEventListener('ended', r, { once: true })))),
          new Promise((r) => setTimeout(r, 450)),
        ]);
      } else {
        await new Promise((r) => setTimeout(r, 120));
      }
    } catch (e) {}
    log('mic_release', { reason: reason || '' });
  }
  async function armMic(reason) {
    if (!active || muted) return;
    try {
      await restartMic();
      log('mic_arm', { reason: reason || '' });
    } catch (e) {
      log('mic_arm_error', { reason: reason || '', err: String(e && e.message || e) });
    }
  }

  function mountDock() {
    document.getElementById('cm_dock')?.remove();
    const info = charInfo();
    const dock = document.createElement('div');
    dock.id = 'cm_dock';
    dock.innerHTML = `
      <div class="cm_head">
        <img class="cm_av" alt="" src="${info.avatar || ''}" onerror="this.style.opacity=.2">
        <div class="cm_meta">
          <div class="cm_name">${info.name.replace(/[<>&]/g, '')}</div>
          <div class="cm_status" id="cm_status">${cfg.holdToTalk ? 'Hold to talk' : 'Listening'}</div>
          <div class="cm_timer" id="cm_timer">00:00</div>
        </div>
        <button type="button" class="cm_x" id="cm_close" title="Hang up" aria-label="Close">✕</button>
      </div>
      <div class="cm_ring_row"><div class="cm_ring" id="cm_ring"></div><span class="cm_hint" id="cm_hint">Half-duplex mic</span></div>
      <button type="button" class="cm_interrupt" id="cm_interrupt" aria-label="Interrupt and speak">✋ Tap to interrupt<small>stops the voice · your turn${cfg.spaceInterrupt !== false ? ' · Space' : ''}</small></button>
      <div class="cm_controls">
        <button type="button" id="cm_mute">Mute</button>
        <button type="button" id="cm_mode">${cfg.holdToTalk ? 'Auto VAD' : 'Hold-to-talk'}</button>
        <button type="button" id="cm_short" class="${cfg.shortTurns ? 'cm_active' : ''}" title="Short spoken replies (prompt hint + max ${cfg.shortMaxTokens} tokens)">${cfg.shortTurns ? 'Short: on' : 'Short: off'}</button>
        <button type="button" id="cm_gear">Settings</button>
        <button type="button" class="cm_hang" id="cm_hang">Hang up</button>
      </div>
      <div class="cm_hold ${cfg.holdToTalk ? 'cm_show' : ''}" id="cm_hold">Hold to talk</div>
      <div class="cm_settings ${settingsOpen ? 'cm_open' : ''}" id="cm_set">${settingsHtml()}</div>
    `;

    const panel = document.getElementById('lt_panel');
    if (panel && getComputedStyle(panel).display !== 'none') {
      const img = document.getElementById('lt_img');
      // Dock UNDER the SceneView image area (before #lt_bar when present)
      if (img && img.parentElement === panel) {
        const bar = document.getElementById('lt_bar');
        if (bar && bar.parentElement === panel) panel.insertBefore(dock, bar);
        else if (img.nextSibling) panel.insertBefore(dock, img.nextSibling);
        else panel.appendChild(dock);
      } else {
        panel.appendChild(dock);
      }
      panel.classList.add('cm_call_active');
    } else {
      dock.classList.add('cm_fallback');
      document.body.appendChild(dock);
    }

    document.getElementById('cm_close').onclick = () => hangup();
    document.getElementById('cm_hang').onclick = () => hangup();
    document.getElementById('cm_mute').onclick = () => {
      muted = !muted;
      try { vad && vad.setMuted(muted); } catch (e) {}
      document.getElementById('cm_mute').classList.toggle('cm_active', muted);
      document.getElementById('cm_mute').textContent = muted ? 'Unmute' : 'Mute';
      setStatus(muted ? 'Muted' : (cfg.holdToTalk ? 'Hold to talk' : 'Listening'));
    };
    document.getElementById('cm_mode').onclick = () => {
      cfg.holdToTalk = !cfg.holdToTalk; save(cfg);
      try { vad && vad.setHoldMode(cfg.holdToTalk); } catch (e) {}
      document.getElementById('cm_mode').textContent = cfg.holdToTalk ? 'Auto VAD' : 'Hold-to-talk';
      document.getElementById('cm_hold').classList.toggle('cm_show', cfg.holdToTalk);
      setStatus(cfg.holdToTalk ? 'Hold to talk' : 'Listening');
    };
    const intr = document.getElementById('cm_interrupt');
    const onIntr = (e) => {
      try { e.preventDefault(); } catch (x) {}
      try { intr.blur(); } catch (x) {}
      if (!interrupt('tap')) setStatus(turnBusy ? 'Interrupt failed' : (cfg.holdToTalk ? 'Hold to talk' : 'Listening'));
    };
    intr.addEventListener('pointerdown', onIntr);
    intr.addEventListener('click', onIntr); // fallback when pointer events are missing (double fire is debounced)
    if (turnBusy) document.getElementById('cm_dock')?.classList.add('cm_busy');
    document.getElementById('cm_short').onclick = () => {
      cfg.shortTurns = !cfg.shortTurns; save(cfg);
      const b = document.getElementById('cm_short');
      b.classList.toggle('cm_active', cfg.shortTurns);
      b.textContent = cfg.shortTurns ? 'Short: on' : 'Short: off';
      applyShortPrompt();
      toastr.info(cfg.shortTurns ? `Short replies ON (1-3 sentences, max ${cfg.shortMaxTokens} tokens)` : 'Short replies OFF', '', { timeOut: 1800 });
    };
    document.getElementById('cm_gear').onclick = () => {
      settingsOpen = !settingsOpen;
      document.getElementById('cm_set').classList.toggle('cm_open', settingsOpen);
    };
    const hold = document.getElementById('cm_hold');
    const down = async (e) => {
      e.preventDefault();
      hold.classList.add('cm_down');
      try {
        if (cfg.halfDuplex && (!vad || !vad.getStream())) await armMic('hold_down');
        vad && vad.setHolding(true);
      } catch (x) {}
    };
    const up = (e) => { e.preventDefault(); hold.classList.remove('cm_down'); try { vad && vad.setHolding(false); } catch (x) {} };
    hold.addEventListener('pointerdown', down);
    hold.addEventListener('pointerup', up);
    hold.addEventListener('pointercancel', up);
    hold.addEventListener('pointerleave', (e) => { if (hold.classList.contains('cm_down')) up(e); });
    bindSettings(document.getElementById('cm_set'));
  }

  async function startCall() {
    if (active) return;
    cfg = load();
    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      toastr.warning('Microphone needs HTTPS or localhost.', '', { timeOut: 5000 });
    }
    const flag = await grokSttFlag();
    try { window.__cmSttLocal = !!(flag && flag.local); } catch (e) {} // komplett lokal: no browser STT, also on iOS
    if (!flag && !isIOS()) {
      toastr.warning('Speech input not detected. Start the stack with "LocalTale Start (local)".', '', { timeOut: 7000 });
    }
    active = true; muted = false; setBusy(false); settingsOpen = false; try { window.__callModeActiveFlag = true; } catch (e) {}
    callStartedAt = Date.now();
    document.getElementById('cm_btn')?.classList.add('cm_on');
    suspendImages();
    mountDock();
    applyShortPrompt();
    timerIv = setInterval(paintTimer, 500);
    try {
      await restartMic();
      setStatus(cfg.holdToTalk ? 'Hold to talk' : 'Listening');
      log('call_start', {
        silenceMs: cfg.silenceMs, echo: cfg.echoCancellation, halfDuplex: !!cfg.halfDuplex, deviceId: cfg.deviceId || 'default',
        flag: !!flag, ios: isIOS(),
      });
      if (!cfg.deviceId) {
        // Hint BT Hands-Free if label suggests it after permission
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const labels = devices.filter(d => d.kind === 'audioinput').map(d => d.label || '');
          if (labels.some(l => /hands-?free|headset|bluetooth|technics|eah/i.test(l))) {
            document.getElementById('cm_hint').textContent = 'Tip: pick Realtek mic (not BT Hands-Free) in Settings';
          }
        } catch (e) {}
      }
    } catch (e) {
      log('mic_error', { err: String(e && e.message || e) });
      toastr.error('Microphone permission failed.', '', { timeOut: 4000 });
      hangup();
    }
  }

  function hangup() {
    if (!active && !document.getElementById('cm_dock')) return;
    active = false; setBusy(false); turnSeq++; capArmed = false; applyShortPrompt(); try { window.__callModeActiveFlag = false; } catch (e) {}
    log('call_end', { ms: callStartedAt ? Date.now() - callStartedAt : 0 });
    try { fillers && fillers.cancel(); } catch (e) {}
    try { tts && tts.abort(); } catch (e) {}
    try { stopIosBrowserRec(); } catch (e) {}
    try { vad && vad.stop(); } catch (e) {}
    stopGeneration();
    if (streamPoll) { clearInterval(streamPoll); streamPoll = 0; }
    if (timerIv) { clearInterval(timerIv); timerIv = 0; }
    restoreImages();
    document.getElementById('lt_panel')?.classList.remove('cm_call_active');
    document.getElementById('cm_dock')?.remove();
    document.getElementById('cm_btn')?.classList.remove('cm_on');
    vad = tts = fillers = null;
  }

  function registerSlash() {
    try {
      const { SlashCommandParser, SlashCommand } = ctx();
      SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'call',
        callback: async (args) => {
          const a = String((args && (args.pipe || args.toString?.())) || '').trim().toLowerCase();
          if (a === 'hangup' || a === 'end' || a === 'stop') { hangup(); return ''; }
          if (active) hangup(); else await startCall();
          return '';
        },
        helpString: 'Start or end Call Mode. /call hangup to end.',
      }));
    } catch (e) { setTimeout(registerSlash, 1000); }
  }

  window.callModeStart = startCall;
  window.callModeHangup = hangup;
  ensureButton();
  [400, 1200, 3000, 6000, 12000].forEach((ms) => setTimeout(ensureButton, ms));
  try {
    if (!window.__cmBtnMo) {
      let t = 0;
      window.__cmBtnMo = new MutationObserver(() => {
        clearTimeout(t);
        t = setTimeout(ensureButton, 120);
      });
      window.__cmBtnMo.observe(document.body, { childList: true, subtree: true });
    }
  } catch (e) {}
  registerSlash();
  log('loaded', { v: '1.3.0-interrupt' });
})().catch((e) => console.warn('[CallMode] init failed', e));
