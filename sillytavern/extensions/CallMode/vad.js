// callmode 2026-10-31: energy VAD + PCM ring buffer (pre-roll), no CDN
export function createVad({
  silenceMs = 800,
  sensitivity = 0.45,
  minSpeechMs = 400,
  preRollMs = 300,
  echoCancellation = false,
  noiseSuppression = false,
  autoGainControl = false,
  deviceId = '',
  onSpeechStart,
  onSpeechEnd,
  onLevel,
} = {}) {
  let stream = null, ctx = null, src = null, analyser = null, proc = null, raf = 0;
  let speaking = false, lastVoice = 0, speechStartedAt = 0, armed = false, muted = false;
  let holdMode = false, holding = false;
  const data = new Uint8Array(1024);

  // Ring buffer of Float32 mono samples (~35 s at 48 kHz)
  let sampleRate = 48000;
  const maxSec = 35;
  let ring = null, ringLen = 0, ringWrite = 0, totalSamples = 0;
  let markSample = 0; // sample index at speech start (absolute)

  const thresh = () => 0.02 + (1 - Math.min(1, Math.max(0, sensitivity))) * 0.25;

  function ensureRing(sr) {
    sampleRate = sr || sampleRate;
    ringLen = Math.max(sampleRate * maxSec, 48000);
    ring = new Float32Array(ringLen);
    ringWrite = 0;
    totalSamples = 0;
  }

  function pushPcm(input) {
    if (!ring) return;
    for (let i = 0; i < input.length; i++) {
      ring[ringWrite] = input[i];
      ringWrite = (ringWrite + 1) % ringLen;
      totalSamples++;
    }
  }

  /** Extract mono PCM from absolute sample [from, to) with optional pre-roll. */
  function slicePcm(fromAbs, toAbs) {
    if (!ring || totalSamples < 1) return new Float32Array(0);
    const earliest = Math.max(0, totalSamples - ringLen);
    let a = Math.max(earliest, fromAbs);
    let b = Math.max(a, Math.min(totalSamples, toAbs));
    const n = b - a;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const abs = a + i;
      const idx = (ringWrite - (totalSamples - abs) + ringLen * 8) % ringLen;
      out[i] = ring[idx];
    }
    return out;
  }

  function pcmToWav(float32) {
    const n = float32.length;
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++, o += 2) {
      let s = Math.max(-1, Math.min(1, float32[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  function emitStart() {
    if (speaking) return;
    speaking = true;
    speechStartedAt = Date.now();
    markSample = totalSamples;
    lastVoice = speechStartedAt;
    try { onSpeechStart && onSpeechStart(); } catch (e) {}
  }

  function emitEnd() {
    if (!speaking) return;
    const dur = Date.now() - speechStartedAt;
    if (dur < minSpeechMs) {
      // too short — discard without ending a turn
      speaking = false;
      return;
    }
    speaking = false;
    const pre = Math.floor((preRollMs / 1000) * sampleRate);
    const from = Math.max(0, markSample - pre);
    const to = totalSamples;
    const pcm = slicePcm(from, to);
    const blob = pcmToWav(pcm);
    const meta = {
      durationMs: Math.round((pcm.length / sampleRate) * 1000),
      samples: pcm.length,
      sampleRate,
      bytes: blob.size,
      mime: 'audio/wav',
      preRollMs,
    };
    try { onSpeechEnd && onSpeechEnd(blob, meta); } catch (e) {}
  }

  function frame() {
    if (!analyser) return;
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / data.length);
    try { onLevel && onLevel(rms); } catch (e) {}
    if (muted || !armed) { raf = requestAnimationFrame(frame); return; }
    if (holdMode) {
      if (holding && !speaking) emitStart();
      if (!holding && speaking) emitEnd();
      raf = requestAnimationFrame(frame); return;
    }
    const now = Date.now();
    if (rms >= thresh()) {
      lastVoice = now;
      if (!speaking) emitStart();
    } else if (speaking && now - lastVoice >= silenceMs) {
      emitEnd();
    }
    raf = requestAnimationFrame(frame);
  }

  async function start(opts = {}) {
    if (stream) return stream;
    if (opts.echoCancellation != null) echoCancellation = !!opts.echoCancellation;
    if (opts.noiseSuppression != null) noiseSuppression = !!opts.noiseSuppression;
    if (opts.autoGainControl != null) autoGainControl = !!opts.autoGainControl;
    if (opts.deviceId != null) deviceId = opts.deviceId || '';
    if (opts.minSpeechMs != null) minSpeechMs = Math.max(200, Number(opts.minSpeechMs) || 400);
    if (opts.preRollMs != null) preRollMs = Math.max(0, Number(opts.preRollMs) || 300);

    const audio = {
      echoCancellation: !!echoCancellation,
      noiseSuppression: !!noiseSuppression,
      autoGainControl: !!autoGainControl,
      channelCount: 1,
    };
    if (deviceId) audio.deviceId = { exact: deviceId };

    stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    ensureRing(ctx.sampleRate);
    src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    // ScriptProcessor for PCM capture (widely supported; worklet not required)
    const bufSize = 4096;
    proc = ctx.createScriptProcessor(bufSize, 1, 1);
    proc.onaudioprocess = (ev) => {
      try { pushPcm(ev.inputBuffer.getChannelData(0)); } catch (e) {}
    };
    src.connect(analyser);
    src.connect(proc);
    proc.connect(ctx.destination); // required for some browsers; keep gain silent via zero? 
    // Avoid feedback: use a zero-gain gain node
    try {
      const g = ctx.createGain();
      g.gain.value = 0;
      proc.disconnect();
      proc.connect(g);
      g.connect(ctx.destination);
    } catch (e) {}
    armed = true;
    raf = requestAnimationFrame(frame);
    return stream;
  }

  function stop() {
    armed = false; speaking = false; holding = false;
    if (raf) cancelAnimationFrame(raf); raf = 0;
    try { proc && proc.disconnect(); } catch (e) {}
    try { src && src.disconnect(); } catch (e) {}
    try { ctx && ctx.close(); } catch (e) {}
    try { stream && stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    stream = ctx = src = analyser = proc = null;
    ring = null;
  }

  return {
    start, stop,
    setSilenceMs(ms) { silenceMs = Math.min(3000, Math.max(300, Number(ms) || 800)); },
    setSensitivity(s) { sensitivity = Math.min(1, Math.max(0, Number(s) || 0.45)); },
    setMuted(v) { muted = !!v; },
    setHoldMode(v) { holdMode = !!v; if (!holdMode) holding = false; },
    setHolding(v) { holding = !!v; },
    setMinSpeechMs(ms) { minSpeechMs = Math.max(200, Number(ms) || 400); },
    setPreRollMs(ms) { preRollMs = Math.max(0, Number(ms) || 300); },
    isSpeaking: () => speaking,
    getStream: () => stream,
  };
}
