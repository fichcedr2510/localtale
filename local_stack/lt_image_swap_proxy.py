#!/usr/bin/env python3
"""lt_image_swap_proxy.py - LocalTale pack (MIT). VRAM smart-swap proxy between SillyTavern and ComfyUI.
SWAP_MODE=parallel: KoboldCpp and the ComfyUI image model stay loaded side by side. Kobold is only unloaded when
free VRAM is really short: SWAP_THRESHOLD_GB applies while the image model is NOT resident yet (first image / after a swap),
RESIDENT_NEED_GB (only render activations + VAE) once it is resident. No /free after an image unless a swap was needed.
Details:

Base behaviour (with optional noimage/nolora markers). Python 3.9+, stdlib only.

SillyTavern (Image Generation, source ComfyUI) -> http://127.0.0.1:8190 (this proxy) -> ComfyUI http://127.0.0.1:8188.
Everything is forwarded unchanged. Only POST /prompt gets the "pause/swap" treatment:
  1. smart check: free VRAM from ComfyUI /system_stats. Enough free (>= SWAP_THRESHOLD_GB) -> render with both loaded.
  2. otherwise: KoboldCpp admin API  POST /api/admin/reload_config {"filename":"unload_model"}  and wait until
     GET /api/v1/model reports "inactive". Optional: stop Chatterbox if VRAM is still short (TTS_STOP_CMD).
  3. forward /prompt, poll /history/<id> until the job is finished, then return ComfyUI's /prompt answer to ST
     (ST then polls /history and fetches /view itself, which finds the finished job at once).
  4. background (overlaps with the user looking at the image): ComfyUI POST /free {"unload_models":true,"free_memory":true},
     then KoboldCpp reload_config {"filename": KOBOLD_RELOAD_TARGET} (default "initial_model"), wait until loaded,
     restart Chatterbox if it was stopped. Kobold reload is ALWAYS attempted, also after errors/timeouts.
  A lock serialises swaps: the next /prompt waits until the previous reload finished.
KoboldCpp must run with --admin --admindir <dir> --adminpassword (password via env KCPP_ADMINPASSWORD, never in files).
Note: the reload restarts KoboldCpp -> KV/prompt cache is lost, the first chat reply reprocesses the whole context.
Log: timings + VRAM only (no prompts, no paths) -> vram_swap_proxy.log next to this script.
"""
import json, os, re, subprocess, sys, threading, time, urllib.error, urllib.request
# latency5: image is returned to ST right after ComfyUI finished (SWAP_RELOAD_BEFORE_REPLY=0 default),
# Kobold reload runs in the background while swap_lock stays held; status file says phase=reloading until Kobold is back,
# SceneView's generate interceptor waits for the model. Fixed sleeps replaced by short polls. ComfyUI /free is skipped when
# the measured free VRAM is enough for Kobold + margin (image model stays resident). Old behaviour: SWAP_RELOAD_BEFORE_REPLY=1,
# SWAP_FAST_POLL=0, KEEP_IMAGE_MODEL=0.
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

def env(name, default): return os.environ.get(name, default)
LISTEN_HOST = env("SWAP_LISTEN_HOST", "127.0.0.1")
LISTEN_PORT = int(env("SWAP_LISTEN_PORT", "8190"))
COMFY = env("COMFY_URL", "http://127.0.0.1:8188").rstrip("/")
KOBOLD = env("KOBOLD_URL", "http://127.0.0.1:5001").rstrip("/")
KOBOLD_PW = env("KCPP_ADMINPASSWORD", "")
RELOAD_TARGET = env("KOBOLD_RELOAD_TARGET", "initial_model")     # or e.g. "chat_12b_16k.kcpps" in --admindir
MODE = env("SWAP_MODE", "smart")                                  # smart | always | off
THRESHOLD_GB = float(env("SWAP_THRESHOLD_GB", "9"))               # free VRAM needed to render SDXL without unloading
TTS_STOP_CMD = env("TTS_STOP_CMD", "")                            # optional, e.g. a .bat that stops Chatterbox
TTS_START_CMD = env("TTS_START_CMD", "")
UNLOAD_TIMEOUT = float(env("KOBOLD_UNLOAD_TIMEOUT_S", "60"))
RELOAD_TIMEOUT = float(env("KOBOLD_RELOAD_TIMEOUT_S", "180"))
RELOAD_BEFORE_REPLY = env("SWAP_RELOAD_BEFORE_REPLY", "0") == "1"   # latency5: 0 = image first, Kobold reload in background (SceneView waits); 1 = old behaviour
FAST_POLL = env("SWAP_FAST_POLL", "1") == "1"                      # latency5: poll instead of fixed sleeps; 0 = old fixed sleeps
KOBOLD_POLL_S = float(env("KOBOLD_POLL_S", "0.25" if FAST_POLL else "0.5"))
HISTORY_POLL_S = float(env("HISTORY_POLL_S", "0.1" if FAST_POLL else "0.25"))
KEEP_IMAGE_MODEL = env("KEEP_IMAGE_MODEL", "1") == "1"             # latency5: skip ComfyUI /free if Kobold fits next to the image model
KEEP_MARGIN_GB = float(env("KEEP_MARGIN_GB", "1.0"))              # extra headroom on top of Kobold's measured footprint
RENDER_TIMEOUT = float(env("RENDER_TIMEOUT_S", "240"))            # ST/Node fetch gives up after ~300 s without headers
NOIMAGE_MARKER = env("NOIMAGE_MARKER", "<noimage:1>")   # optional: marker in a character prompt prefix -> image request is refused
NOACT_MARKER = env("NOACT_MARKER", "<nolora:1>")       # optional: marker in a character prompt prefix -> all <lora:...> tags are removed
LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "lt_image_swap_proxy.log")
RESIDENT_NEED_GB = float(env("RESIDENT_NEED_GB", "2.5"))   # parallel: free VRAM needed when the image model is already in VRAM
state = {"comfy_resident": False, "kobold_gb": None}   # kobold_gb = measured VRAM footprint of the text model (free after unload - free before)

swap_lock = threading.Lock()

# ---- Status-Lampe fuer SillyTavern (SceneView): GET /swap_status + Datei in ST user/files ----
STATUS_FILE = env("SWAP_STATUS_FILE", "")   # set by the start script: <SillyTavern>/data/default-user/user/files/swap_status.json
status = {"phase": "idle", "kobold": "unknown", "rendering": False}
status_lock = threading.Lock()
def status_snapshot():
    with status_lock:
        s = dict(status)
    ph = s["phase"]
    kob = {"unloading": "unloading", "unloaded": "unloaded", "reloading": "reloading"}.get(ph, s["kobold"])
    return {"kobold": kob, "rendering": s["rendering"], "phase": ph, "mode": MODE, "ts": time.time()}
def write_status():
    if not STATUS_FILE: return
    try:
        tmp = STATUS_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f: json.dump(status_snapshot(), f)
        os.replace(tmp, STATUS_FILE)
    except OSError: pass
def set_status(**kw):
    with status_lock: status.update(kw)
    write_status()
def status_heartbeat():
    while True:
        if status["phase"] == "idle":
            m = kobold_model()
            set_status(kobold="off" if m is None else ("unloaded" if m.endswith("inactive") else "loaded"))
        else:
            write_status()
        time.sleep(2.0)

LORA_TAG = re.compile(r"<lora:[^>]*>")

def apply_markers(body):
    """Optional markers: returns (blocked, body). Markers come from the character prompt prefix in SillyTavern."""
    try: obj = json.loads(body or b"{}")
    except Exception: return False, body
    found = {"noimage": False, "noact": False}
    def scan(o):
        if isinstance(o, dict): return {k: scan(v) for k, v in o.items()}
        if isinstance(o, list): return [scan(v) for v in o]
        if isinstance(o, str):
            if NOIMAGE_MARKER in o: found["noimage"] = True
            if NOACT_MARKER in o:
                found["noact"] = True
                o = LORA_TAG.sub("", o.replace(NOACT_MARKER, ""))
        return o
    obj = scan(obj)
    if found["noimage"]: return True, body
    if found["noact"]:
        log("marker nolora: lora tags removed")
        return False, json.dumps(obj).encode()
    return False, body

def log(msg):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + msg
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f: f.write(line + "\n")
    except OSError: pass

def http(method, url, body=None, headers=None, timeout=30):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, dict(r.headers), r.read()

def jget(url, timeout=10):
    return json.loads(http("GET", url, timeout=timeout)[2] or b"{}")

def jpost(url, obj, auth=False, timeout=30):
    h = {"Content-Type": "application/json"}
    if auth and KOBOLD_PW: h["Authorization"] = "Bearer " + KOBOLD_PW
    return http("POST", url, json.dumps(obj).encode(), h, timeout)

def vram_free_gb():
    # nvidia-smi first (on Windows/WDDM ComfyUI /system_stats does not see the VRAM KoboldCpp uses)
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.free,memory.total", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout.split("\n")[0]
        free, total = [float(x) / 1024 for x in out.split(",")]
        return free, total
    except Exception:
        pass
    try:
        dev = jget(COMFY + "/system_stats")["devices"][0]
        return dev["vram_free"] / 1024**3, dev["vram_total"] / 1024**3
    except Exception:
        return None, None

def kobold_model():
    try: return jget(KOBOLD + "/api/v1/model", timeout=5).get("result", "")
    except Exception: return None          # server restarting / down

def kobold_switch(target, want_loaded, timeout):
    """reload_config returns at once; KoboldCpp restarts in the background. Poll /api/v1/model."""
    t0 = time.time()
    jpost(KOBOLD + "/api/admin/reload_config", {"filename": target}, auth=True)
    time.sleep(0.2 if FAST_POLL else 1.0)   # latency5: the old state never matches the wanted state, so polling early is safe
    while time.time() - t0 < timeout:
        m = kobold_model()
        if m is not None:
            inactive = m.endswith("inactive")
            if (want_loaded and not inactive) or (not want_loaded and inactive):
                return time.time() - t0
        time.sleep(KOBOLD_POLL_S)
    raise TimeoutError(f"kobold {target} not done after {timeout:.0f}s")

def run_cmd(cmd, label):
    if not cmd: return False
    try:
        subprocess.run(cmd, shell=True, timeout=60); log(f"{label}: ran"); return True
    except Exception as e:
        log(f"{label}: failed {type(e).__name__}"); return False

def wait_history(prompt_id):
    t0 = time.time()
    while time.time() - t0 < RENDER_TIMEOUT:
        try:
            item = jget(f"{COMFY}/history/{prompt_id}").get(prompt_id)
            if item and (item.get("status", {}).get("completed") or item.get("status", {}).get("status_str") in ("success", "error")):
                return item.get("status", {}).get("status_str", "?"), time.time() - t0
        except Exception: pass
        time.sleep(HISTORY_POLL_S)
    return "timeout", time.time() - t0

def wait_vram(min_gb, max_s, stable_gb=0.15):
    """latency5: poll nvidia-smi until free VRAM >= min_gb AND two reads in a row agree within stable_gb
    (driver finished releasing), or max_s passed. Returns the last free value."""
    t0 = time.time(); prev = None; free = vram_free_gb()[0]
    while time.time() - t0 < max_s:
        if free is not None and (min_gb is None or free >= min_gb) and prev is not None and abs(free - prev) <= stable_gb:
            break
        time.sleep(0.2); prev, free = free, vram_free_gb()[0]
    return free

def restore(tts_stopped, t_start):
    """Background: free ComfyUI, reload KoboldCpp (always tried), restart TTS. Releases swap_lock."""
    try:
        free_now = vram_free_gb()[0]; need_k = state.get("kobold_gb")
        keep = (KEEP_IMAGE_MODEL and free_now is not None and need_k is not None and free_now >= need_k + KEEP_MARGIN_GB)
        if keep:
            state["comfy_resident"] = True
            log(f"comfy /free skipped (image model stays loaded): vram_free={fmt(free_now)} GB >= kobold {fmt(need_k)} + margin {KEEP_MARGIN_GB}")
        else:
            try:
                jpost(COMFY + "/free", {"unload_models": True, "free_memory": True}); state["comfy_resident"] = False
                if FAST_POLL: f2 = wait_vram((need_k + 0.3) if need_k is not None else None, 1.5)
                else: time.sleep(1.5); f2 = vram_free_gb()[0]
                log(f"comfy /free sent, vram_free={fmt(f2)} GB (kobold needs {fmt(need_k)})")
            except Exception as e: log(f"comfy /free failed {type(e).__name__}")
        m = kobold_model()
        if m and not m.endswith("inactive"):
            log("kobold still loaded, no reload needed")
        set_status(phase="reloading", rendering=False)
        for attempt in ((1, 2) if not (m and not m.endswith("inactive")) else ()):
            try:
                dt = kobold_switch(RELOAD_TARGET, True, RELOAD_TIMEOUT)
                log(f"kobold reload ok attempt={attempt} reload_s={dt:.1f}"); break
            except Exception as e:
                log(f"kobold reload FAILED attempt={attempt} {type(e).__name__}: {e}")
                if attempt == 2:
                    log("kobold still unloaded -> open KoboldAI Lite > Admin > initial_model, or restart via launcher")
        if tts_stopped: run_cmd(TTS_START_CMD, "tts start")
        log(f"swap cycle total_s={time.time()-t_start:.1f} vram_free_after={fmt(vram_free_gb()[0])} GB")
    finally:
        set_status(phase="idle")
        swap_lock.release()

def fmt(x): return "?" if x is None else f"{x:.1f}"

class Proxy(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass   # no request lines (they may contain file names)

    def forward(self, method, body=None):
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "content-length", "connection", "accept-encoding")}
        try:
            status, rh, data = http(method, COMFY + self.path, body, hdrs, timeout=RENDER_TIMEOUT + 30)
        except urllib.error.HTTPError as e:
            status, rh, data = e.code, dict(e.headers), e.read()
        except Exception as e:
            status, rh, data = 502, {"Content-Type": "text/plain"}, f"proxy: ComfyUI unreachable ({type(e).__name__})".encode()
        self.reply(status, rh, data)
        return status, data

    def reply(self, status, rh, data):
        self.send_response(status)
        for k, v in rh.items():
            if k.lower() not in ("content-length", "transfer-encoding", "connection", "content-encoding"):
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers(); self.wfile.write(data)

    def do_GET(self):
        if self.path.split("?")[0] == "/swap_status":
            return self.reply(200, {"Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*"}, json.dumps(status_snapshot()).encode())
        self.forward("GET")

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.split("?")[0] == "/prompt":
            blocked, body = apply_markers(body)
            if blocked:
                log("marker noimage: render request refused")
                msg = {"error": {"type": "blocked", "message": "Image generation is disabled for this card", "details": ""}, "node_errors": {}}
                return self.reply(400, {"Content-Type": "application/json"}, json.dumps(msg).encode())
        if self.path.split("?")[0] != "/prompt" or MODE == "off":
            return self.forward("POST", body)
        swap_lock.acquire()                     # waits for a previous reload to finish
        t0 = time.time(); handed_off = False; tts_stopped = False; unloaded = False
        try:
            free, total = vram_free_gb(); free_before = free
            thr = (RESIDENT_NEED_GB if state["comfy_resident"] else THRESHOLD_GB) if MODE == "parallel" else THRESHOLD_GB
            need = MODE == "always" or free is None or free < thr
            log(f"render request mode={MODE} vram_free={fmt(free)}/{fmt(total)} GB threshold={thr} resident={state['comfy_resident']} swap={need}")
            if need:
                try:
                    set_status(phase="unloading")
                    dt = kobold_switch("unload_model", False, UNLOAD_TIMEOUT); unloaded = True
                    set_status(phase="unloaded")
                    if FAST_POLL: free = wait_vram(THRESHOLD_GB, 1.5)
                    else: time.sleep(1.0); free = vram_free_gb()[0]
                    if free is not None and free_before is not None and free > free_before:
                        state["kobold_gb"] = max(free - free_before, state["kobold_gb"] or 0.0)   # largest footprint seen = safe side
                    log(f"kobold unloaded unload_s={dt:.1f} vram_free={fmt(free)} GB kobold_gb={fmt(state['kobold_gb'])}")
                except Exception as e:
                    log(f"kobold unload FAILED {type(e).__name__} -> rendering anyway (fallback: both loaded)")
                    unloaded = True   # make sure restore() still asks Kobold for the model
                if free is not None and free < THRESHOLD_GB and TTS_STOP_CMD:
                    tts_stopped = run_cmd(TTS_STOP_CMD, "tts stop (VRAM still short)")
            status, data = None, b""
            set_status(rendering=True)
            hdrs = {"Content-Type": self.headers.get("Content-Type", "application/json")}
            try:
                status, rh, data = http("POST", COMFY + "/prompt", body, hdrs, timeout=60)
            except urllib.error.HTTPError as e:
                status, rh, data = e.code, dict(e.headers), e.read()
            except Exception as e:
                status, rh, data = 502, {"Content-Type": "text/plain"}, f"proxy: ComfyUI unreachable ({type(e).__name__})".encode()
            if status == 200:
                pid = json.loads(data or b"{}").get("prompt_id", "")
                res, rs = wait_history(pid) if pid else ("no_id", 0.0)
                set_status(rendering=False)
                log(f"render result={res} render_s={rs:.1f} vram_free_during_end={fmt(vram_free_gb()[0])} GB")
                if res == "success" and not unloaded: state["comfy_resident"] = True
            else:
                log(f"comfy /prompt rejected status={status}")
            if RELOAD_BEFORE_REPLY and (unloaded or tts_stopped):
                handed_off = True
                restore(tts_stopped, t0)       # reload Kobold first, so the chat works as soon as the image shows
                self.reply(status, rh, data)
            else:
                swapped = unloaded or tts_stopped
                if swapped: set_status(phase="reloading", rendering=False)   # latency5: status says "not ready" BEFORE ST sees the image
                try: self.reply(status, rh, data)   # image goes to ST now; reload overlaps with viewing (swap_lock stays held by restore)
                except Exception as e: log(f"reply to ST failed {type(e).__name__}")
                if swapped:
                    log(f"image returned before kobold reload, reply_s={time.time()-t0:.1f}")
                    threading.Thread(target=restore, args=(tts_stopped, t0), daemon=True).start(); handed_off = True
                else:
                    log(f"no swap needed, total_s={time.time()-t0:.1f}")
        except Exception as e:
            log(f"proxy error {type(e).__name__}")
            if unloaded or tts_stopped:
                threading.Thread(target=restore, args=(tts_stopped, t0), daemon=True).start(); handed_off = True
            try: self.reply(502, {"Content-Type": "text/plain"}, b"proxy error")
            except Exception: pass
        finally:
            if not handed_off:
                set_status(rendering=False)
                if unloaded: set_status(phase="idle")
                swap_lock.release()

def main():
    threading.Thread(target=status_heartbeat, daemon=True).start()
    if MODE != "off" and not KOBOLD_PW:
        log("warning: KCPP_ADMINPASSWORD not set; KoboldCpp admin calls only work if Kobold runs without a password")
    log(f"latency5 reload_before_reply={int(RELOAD_BEFORE_REPLY)} fast_poll={int(FAST_POLL)} keep_image_model={int(KEEP_IMAGE_MODEL)} keep_margin={KEEP_MARGIN_GB}")
    log(f"vram_swap_proxy_parallel resident_need={RESIDENT_NEED_GB} threshold={THRESHOLD_GB} listening {LISTEN_HOST}:{LISTEN_PORT} -> comfy {COMFY}, kobold {KOBOLD}, mode={MODE}")
    ThreadingHTTPServer((LISTEN_HOST, LISTEN_PORT), Proxy).serve_forever()

if __name__ == "__main__":
    try: main()
    except KeyboardInterrupt: sys.exit(0)
