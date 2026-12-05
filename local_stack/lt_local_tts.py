#!/usr/bin/env python3
"""lt_local_tts.py - LocalTale pack (MIT). Fully local TTS bridge for the FULLY LOCAL mode.
OpenAI-compatible speech API, so SillyTavern ('OpenAI Compatible' TTS, http://127.0.0.1:7861/v1/audio/speech) needs no change:
  POST /v1/audio/speech {model, voice, input, speed}  -> audio/wav
  GET  /v1/models, GET /health
Model: ChatterboxMultilingualTTS (de, en, ja ... 23 langs), weights from the local HF cache (HF_HUB_OFFLINE=1, no internet).
voice: a Grok voice id (eve, ara, celeste, aurora, liora, luna, iris, carina) mapped to a reference wav via
lt_voices.json, OR directly the stem of a wav in LT_VOICES_DIR (default <install>\\voices).
Log: timings only (no text) -> <install>\\logs\\lt_local_tts.log. Run with the Chatterbox venv python the installer creates.
Features:
- prep_text(): Grok-only markup is never read aloud: hidden speaker markers [[Name]], inline tags [laugh] [sigh] ...,
  wrapping tags <whisper>..</whisper> (text kept), curly aliases {laugh} {whisper: ..} {soft}..{/soft}, other <html>.
  [pause]/[long-pause] become real pauses.
- MP3 streaming: answer is audio/mpeg sent per segment (chunked) via ffmpeg, as ST 1.19 latency build expects
  (MediaSource 'audio/mpeg'). Fallback: whole WAV if ffmpeg is missing or response_format=wav.
- Stops generating when the client disconnects (call mode / user interrupts) -> GPU is free at once.
- Pause lengths from voice map "pause_ms" (slightly slower, natural pauses). English male ids get a male ref.
- A direct reference name (your own voice in voices\\own) is used as-is, any language.
- German: map key de_source picks ref_de or ref_alt first. LOCAL_STT_FLAG -> local Whisper flag for SillyTavern.
"""
import io, json, os, re, sys, threading, time, wave
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("LOCAL_TTS_PORT", "7861"))
LANG = os.environ.get("LOCAL_TTS_LANG", "auto")
ROOT = os.environ.get("LT_ROOT", os.path.dirname(HERE))
VOICES = os.environ.get("LT_VOICES_DIR", os.path.join(ROOT, "voices"))
REF_DIRS = [VOICES, os.path.join(VOICES, "own")]
MAP_FILE = os.environ.get("LT_VOICE_MAP", os.path.join(HERE, "lt_voices.json"))
LOG = os.path.join(ROOT, "logs", "lt_local_tts.log")
sys.path.insert(0, HERE)

def log(m):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + m
    print(line, flush=True)
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f: f.write(line + "\n")
    except OSError: pass

def load_map():
    try:
        with open(MAP_FILE, encoding="utf-8-sig") as f: return json.load(f)
    except Exception as e:
        log(f"voice map not readable ({type(e).__name__}), using defaults"); return {"voices": {}, "default": "eve"}

# --- Grok tag cleanup (2026-11-20) -------------------------------------------------------
INLINE_TAGS = ["pause", "long-pause", "hum-tune", "laugh", "chuckle", "giggle", "cry", "tsk", "tongue-click",
               "lip-smack", "breath", "inhale", "exhale", "sigh", "lipsmack", "gasp", "whimper", "kiss"]
WRAP_TAGS = ["soft", "whisper", "loud", "build-intensity", "decrease-intensity", "higher-pitch", "lower-pitch",
             "slow", "fast", "sing-song", "singing", "emphasis"]
PAUSE = " \u2026 "   # ellipsis -> segment_for_tts makes a long pause
_W = "|".join(re.escape(t) for t in WRAP_TAGS)
def prep_text(t):
    t = str(t or "")
    t = re.sub(r"\[\[[^\[\]\n]{1,60}\]\]", " ", t)                                  # hidden speaker markers
    t = re.sub(r"\{\s*(" + _W + r")\s*:([^{}]*)\}", r"\2", t, flags=re.I)            # {whisper: text}
    t = re.sub(r"\{\s*/?\s*(" + _W + r")\s*\}", " ", t, flags=re.I)                  # {soft} .. {/soft}
    t = re.sub(r"[\[{]\s*(long[ _-]?pause|pause)\s*[\]}]", PAUSE, t, flags=re.I)     # pauses -> real pause
    t = re.sub(r"[\[{]\s*([a-zA-Z][a-zA-Z _-]{0,24})\s*[\]}]", " ", t)               # other inline sound tags
    t = re.sub(r"</?\s*(" + _W + r")\s*>", " ", t, flags=re.I)                       # wrapping tags, text kept
    t = re.sub(r"</?[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]{0,80})?/?>", " ", t)               # any other html-ish tag
    t = re.sub(r"(\s*\u2026\s*){2,}", PAUSE, t)
    t = re.sub(r"^[\s\u2026]+", "", t)
    return re.sub(r"[ \t]{2,}", " ", t).strip()

KANA = re.compile(r"[\u3040-\u30ff]")
def jp_only(t):
    if not KANA.search(t): return t
    q = [m.strip() for m in re.findall(r"\u300c([^\u300d]+)\u300d", t) if KANA.search(m) or re.search(r"[\u4e00-\u9fff]", m)]
    return "\u3002".join(q) if q else t
DE_W = re.compile(r" (und|ich|du|nicht|der|die|das|ist|mit|mein|dich|bist|auch|was|wie|ein|eine|zu|f\u00fcr|schatz) ")
EN_W = re.compile(r" (the|and|you|is|my|with|not|what|your|are|to|of) ")
def pick_lang(t):
    if KANA.search(t): return "ja"
    if LANG != "auto": return LANG
    s = " " + t.lower() + " "
    s2 = re.sub(r"[^\w\u00e4\u00f6\u00fc\u00df]+", "  ", s)
    if re.search(r"[\u00e4\u00f6\u00fc\u00df\u201e]", s): return "de"
    return "de" if len(DE_W.findall(s2)) > len(EN_W.findall(s2)) else "en"

def segments(text, lang, vmap=None):
    pm = dict(sentence_ms=850, comma_ms=360, ellipsis_ms=1000)   # slightly slower, natural pauses
    try: pm.update({k: int(v) for k, v in ((vmap or {}).get("pause_ms") or {}).items() if k in pm})
    except Exception: pass
    if lang == "ja":
        parts = [p.strip() for p in re.split(r"(?<=[\u3002\uff01\uff1f!?])", text) if p.strip()]
        return [(p, 500) for p in parts]
    from lt_textclean import segment_for_tts
    out = []
    for t, ms in segment_for_tts(text, **pm):
        t = re.sub(r"^[\s!?.,;:\u2026]+", "", t)   # e.g. 'Hah—!' -> onomatopoeia removed, '!' left over
        if re.search(r"\w", t): out.append((t, ms))
    return out

model = None; gen_lock = threading.Lock(); cond_cache = {}
def resolve_ref(voice, vmap, lang="en"):
    v = (voice or "").strip(); vs = vmap.get("voices", {})
    entry = vs.get(v.lower())
    if entry is None and v:      # direct reference name (own voice in voices\own), any language
        for d in REF_DIRS:
            p = os.path.join(d, v if v.lower().endswith(".wav") else v + ".wav")
            if os.path.isfile(p): return p, {}
    if lang == "de":  # German: ref_alt first, then native ref_de. Map key "de_source": "ref_de" swaps the order.
        e = entry or {}
        src = e if e else (vs.get(vmap.get("default_de", ""), {}) or {})
        order = ["ref_de", "ref_alt"] if vmap.get("de_source", "ref_alt") == "ref_de" else ["ref_alt", "ref_de"]
        for key in order:
            r = src.get(key)
            if not r: continue
            for d in REF_DIRS:
                p = os.path.join(d, r)
                if os.path.isfile(p): return p, e

    if entry is None and v:      # direct reference name, e.g. 'fictional_proud_noble'
        for d in REF_DIRS:
            p = os.path.join(d, v if v.lower().endswith(".wav") else v + ".wav")
            if os.path.isfile(p): return p, {}
    entry = entry or vs.get(vmap.get("default", "eve")) or {}
    ref = entry.get("ref")
    if not ref:  # e.g. male id with only a German ref -> English male fallback, never the female default
        fb = vmap.get("default_male_en" if v.lower() in MALE_IDS else "default", "eve")
        ref = (vs.get(fb) or {}).get("ref") or "default"
    for d in REF_DIRS:
        p = os.path.join(d, ref)
        if os.path.isfile(p): return p, entry
    log("reference wav missing -> built-in default voice")   # pack: no voice kit installed yet
    return None, entry
MALE_IDS = {"leo", "rex", "orion", "atlas", "sal"}

def synth_iter(text, voice, speed, info):
    """Yields float32 numpy chunks (segment audio + its pause). Holds gen_lock for the whole answer."""
    import numpy as np
    from lt_textclean import trim_edges
    vmap = load_map(); lang = pick_lang(text); ref, entry = resolve_ref(voice, vmap, lang)
    de = lang == "de"
    exg = float(entry.get("exaggeration_de" if de else "exaggeration", vmap.get("exaggeration_de" if de else "exaggeration", 0.5)))
    cfg = float(entry.get("cfg_weight_de" if de else "cfg_weight", vmap.get("cfg_weight_de" if de else "cfg_weight", 0.4)))
    if de and os.environ.get("LOCAL_TTS_CFG_DE"): cfg = float(os.environ["LOCAL_TTS_CFG_DE"])
    temp = float(entry.get("temperature", vmap.get("temperature", 0.8)))
    segs = segments(text, lang, vmap)
    info.update(lang=lang, segs=len(segs))
    if not segs: return
    sr = model.sr
    with gen_lock:
        key = (ref, exg)
        if "__builtin__" not in cond_cache: cond_cache["__builtin__"] = model.conds   # conds.pt default voice
        if ref is None:
            model.conds = cond_cache["__builtin__"]
        else:
            if key not in cond_cache:
                model.prepare_conditionals(ref, exaggeration=exg); cond_cache[key] = model.conds
            model.conds = cond_cache[key]
        for i, (chunk, pause) in enumerate(segs):
            if info.get("abort"): break
            wav = model.generate(chunk, language_id=lang, exaggeration=exg, cfg_weight=cfg, temperature=temp, **GEN_KW)
            a = trim_edges(wav.squeeze(0).numpy(), sr)
            if abs(speed - 1.0) > 0.02:
                import librosa
                a = librosa.effects.time_stretch(a.astype(np.float32), rate=speed)
            if i < len(segs) - 1: a = np.concatenate([a, np.zeros(int(sr * pause / 1000), dtype=np.float32)])
            yield a.astype(np.float32)

def pcm16(a):
    import numpy as np
    return (np.clip(a, -1, 1) * 32767).astype("<i2").tobytes()

def wav_bytes(pcm, sr):
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm)
    return b.getvalue()

import shutil, subprocess
FFMPEG = os.environ.get("LOCAL_TTS_FFMPEG") or shutil.which("ffmpeg")

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def send(self, code, ctype, data):
        if isinstance(data, str): data = data.encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*"); self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        p = self.path.split("?")[0]
        if p.startswith("/v1/models"): return self.send(200, "application/json", json.dumps({"data": [{"id": "grok-tts", "object": "model"}]}))
        if p in ("/", "/health"): return self.send(200 if model else 503, "text/plain", "chatterbox local tts " + ("ready" if model else "loading"))
        self.send(404, "text/plain", "not found")
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if not self.path.startswith("/v1/audio/speech"): return self.send(404, "text/plain", "not found")
        if model is None: return self.send(503, "text/plain", "model still loading")
        try:
            j = json.loads(body or b"{}")
            text = jp_only(prep_text(str(j.get("input", "")).strip()))
            if not text or not re.search(r"\w", text): return self.send(400, "text/plain", "nothing speakable")
            speed = min(1.5, max(0.7, float(j.get("speed") or 1)))
            fmt = str(j.get("response_format") or "mp3").lower()
            voice = str(j.get("voice", "")); info = {}; t0 = time.time()
            if fmt == "mp3" and FFMPEG: return self.stream_mp3(text, voice, speed, info, t0)
            pcm = b"".join(pcm16(a) for a in synth_iter(text, voice, speed, info))
            if not pcm: return self.send(400, "text/plain", "nothing speakable")
            log(f"ok wav voice={voice} lang={info.get('lang')} chars={len(text)} segs={info.get('segs')} s={time.time()-t0:.1f}")
            self.send(200, "audio/wav", wav_bytes(pcm, model.sr))
        except Exception as e:
            log(f"error {type(e).__name__}: {str(e)[:200]}")
            try: self.send(500, "text/plain", type(e).__name__)
            except Exception: pass

    def stream_mp3(self, text, voice, speed, info, t0):
        sr = model.sr
        gen = synth_iter(text, voice, speed, info)
        try: first = next(gen)          # errors before headers -> proper 500
        except StopIteration: return self.send(400, "text/plain", "nothing speakable")
        p = subprocess.Popen([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", "pipe:0",
                              "-c:a", "libmp3lame", "-b:a", "96k", "-write_xing", "0", "-id3v2_version", "0", "-flush_packets", "1", "-f", "mp3", "pipe:1"],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
        self.send_response(200); self.send_header("Content-Type", "audio/mpeg"); self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Cache-Control", "no-cache"); self.send_header("Access-Control-Allow-Origin", "*"); self.end_headers()
        ttfb = [None]
        def pump():
            try:
                while True:
                    d = p.stdout.read(4096)
                    if not d: break
                    if info.get("abort"): continue
                    try:
                        self.wfile.write(b"%x\r\n" % len(d) + d + b"\r\n"); self.wfile.flush()
                        if ttfb[0] is None: ttfb[0] = time.time() - t0
                    except OSError: info["abort"] = True
            finally:
                try: p.stdout.close()
                except Exception: pass
        th = threading.Thread(target=pump, daemon=True); th.start()
        try:
            for a in ([first] if info.get("abort") else __import__("itertools").chain([first], gen)):
                if info.get("abort"): break
                try: p.stdin.write(pcm16(a))
                except OSError: info["abort"] = True; break
        finally:
            gen.close()
            try: p.stdin.close()
            except Exception: pass
            th.join(30)
            try: p.kill()
            except Exception: pass
        if not info.get("abort"):
            try: self.wfile.write(b"0\r\n\r\n"); self.wfile.flush()
            except OSError: info["abort"] = True
        self.close_connection = True
        log(f"{'aborted' if info.get('abort') else 'ok'} mp3 voice={voice} lang={info.get('lang')} chars={len(text)} segs={info.get('segs')} "
            f"first_audio_s={(ttfb[0] or 0):.1f} s={time.time()-t0:.1f}")

# --- Chatterbox Multilingual V3 (2026-10-25) -------------------------------------------
# CB_T3=v3 (default) loads t3_mtl23ls_v3.safetensors from the local HF cache; CB_T3=v2 = old model (rollback).
# Package chatterbox-tts 0.1.6 stays unchanged; like upstream master, V3 runs without the legacy alignment analyzer.
T3_VER = os.environ.get("CB_T3", "v3").lower()
GEN_KW = {"repetition_penalty": 1.2} if T3_VER == "v3" else {}  # upstream V3 default (#516); 2.0 makes V3 run on to the 1000-token cap
def load_model(dev):
    import torch
    from pathlib import Path
    from huggingface_hub import snapshot_download
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS, Conditionals
    from chatterbox.models.t3 import T3
    from chatterbox.models.t3.modules.t3_config import T3Config
    from chatterbox.models.s3gen import S3Gen
    from chatterbox.models.tokenizers import MTLTokenizer
    from chatterbox.models.voice_encoder import VoiceEncoder
    from safetensors.torch import load_file
    t3f = "t3_mtl23ls_v3.safetensors" if T3_VER == "v3" else "t3_mtl23ls_v2.safetensors"
    md = os.environ.get("CB_MODEL_DIR", "")  # installer downloads + sha256-checks the files into this folder
    d = Path(md) if md and os.path.isdir(md) else Path(snapshot_download(repo_id="ResembleAI/chatterbox", allow_patterns=["ve.pt", t3f, "s3gen.pt", "grapheme_mtl_merged_expanded_v1.json", "conds.pt", "Cangjie5_TC.json"]))
    if T3_VER == "v3":
        import chatterbox.models.t3.t3 as t3mod
        class _NoAlign:
            def __init__(self, *a, eos_idx=None, **k): self.eos_idx = eos_idx
            def step(self, logits, next_token=None): return logits
        t3mod.AlignmentStreamAnalyzer = _NoAlign
    ml = None if dev == "cuda" else torch.device("cpu")
    ve = VoiceEncoder(); ve.load_state_dict(torch.load(d / "ve.pt", map_location=ml, weights_only=True)); ve.to(dev).eval()
    t3 = T3(T3Config.multilingual()); st = load_file(d / t3f)
    if "model" in st.keys(): st = st["model"][0]
    t3.load_state_dict(st); t3.to(dev).eval()
    s3 = S3Gen(); s3.load_state_dict(torch.load(d / "s3gen.pt", map_location=ml, weights_only=True)); s3.to(dev).eval()
    tok = MTLTokenizer(str(d / "grapheme_mtl_merged_expanded_v1.json"))
    conds = Conditionals.load(d / "conds.pt", map_location=ml).to(dev) if (d / "conds.pt").exists() else None
    return ChatterboxMultilingualTTS(t3, s3, ve, tok, dev, conds=conds)

# --- local STT flag (2026-11-22, komplett lokal mode) -------------------------------------------------
# Only when LOCAL_STT_FLAG is set (11_Chatterbox_KomplettLokal): writes ST user/files/grok_stt.json every 60 s with
# port 5001 + local=true, so GrokSTT/CallMode send speech to KoboldCpp's built-in Whisper instead of xAI.
# Bridge stopped -> flag is stale after 3 min -> extensions fall back as before.
STT_FLAG = os.environ.get("LOCAL_STT_FLAG", "")
def stt_flag_loop():
    port = int(os.environ.get("LOCAL_STT_PORT", "5001")); lang = os.environ.get("LOCAL_STT_LANG", "de")
    while True:
        try:
            tmp = STT_FLAG + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"on": True, "ts": int(time.time() * 1000), "lang": lang, "port": port, "local": True, "engine": "koboldcpp-whisper"}, f)
            os.replace(tmp, STT_FLAG)
        except Exception as ex:
            log(f"stt flag write failed {type(ex).__name__}")
        time.sleep(60)

def main():
    global model
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    if STT_FLAG: threading.Thread(target=stt_flag_loop, daemon=True).start(); log("local STT flag on -> KoboldCpp Whisper (port " + os.environ.get("LOCAL_STT_PORT", "5001") + ")")
    log(f"chatterbox local tts listening 127.0.0.1:{PORT} (loading model ...)")
    import torch
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    t0 = time.time(); dev = "cuda" if torch.cuda.is_available() else "cpu"
    m = load_model(dev)
    model = m
    log(f"model {T3_VER} ready on {dev} in {time.time()-t0:.1f}s, vram_alloc={torch.cuda.memory_allocated()/1024**3 if dev=='cuda' else 0:.2f} GB")
    try:
        while True: time.sleep(3600)
    except KeyboardInterrupt: pass

if __name__ == "__main__": main()
