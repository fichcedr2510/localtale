// lt_set_st_local.js - LocalTale pack (MIT). Points SillyTavern at the FULLY LOCAL stack. ST must be stopped.
// Usage: node lt_set_st_local.js <settings.json> <contextSize> [presetFile]
// Sets: LLM = KoboldCpp text completion :5001, ST context = Kobold context, TTS = OpenAI Compatible -> local Chatterbox :7861,
//       STT = KoboldCpp (built-in Whisper), images = ComfyUI via the swap proxy :8190 + pack workflow,
//       turns cloud helpers (auto-translate, cloud captions) off.
// Prints no keys. Writes atomically. Safe to run on every start.
'use strict';
const fs = require('fs');
const path = require('path');
const [settingsPath, ctxArg, presetFile] = process.argv.slice(2);
if (!settingsPath || !fs.existsSync(settingsPath)) { console.error('settings.json not found: ' + settingsPath); process.exit(2); }
const ctx = parseInt(ctxArg || '65536', 10);
const s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
const e = s.extension_settings = s.extension_settings || {};
const out = [];

// LLM
s.main_api = 'textgenerationwebui';
const tg = s.textgenerationwebui_settings = s.textgenerationwebui_settings || {};
tg.type = 'koboldcpp';
tg.server_urls = tg.server_urls || {}; tg.server_urls.koboldcpp = 'http://127.0.0.1:5001';
out.push('LLM=KoboldCpp @5001');
// context must match the KoboldCpp --contextsize, otherwise Kobold silently cuts the start (system prompt) of long chats
if (Number.isFinite(ctx) && ctx > 0) {
  s.max_context = ctx;
  if (s.power_user) s.power_user.max_context_unlocked = ctx > 32768 ? true : s.power_user.max_context_unlocked;
  out.push('context=' + ctx);
}
// sampler preset (temp 1, min_p 0.05, DRY 0.8, XTC 0.5, rep_pen 1.03) - name + values, so ST shows and uses it
if (presetFile && fs.existsSync(presetFile)) {
  const p = JSON.parse(fs.readFileSync(presetFile, 'utf8'));
  for (const k of ['temp', 'min_p', 'top_p', 'top_k', 'rep_pen', 'rep_pen_range', 'dry_multiplier', 'dry_base', 'dry_allowed_length', 'xtc_threshold', 'xtc_probability', 'dynatemp', 'smoothing_factor', 'mirostat_mode', 'banned_tokens']) if (k in p) tg[k] = p[k];
  tg.preset = path.basename(presetFile, '.json');
  if (p.genamt) s.amount_gen = p.genamt;
  out.push('preset=' + tg.preset);
}

// TTS (local Chatterbox, OpenAI-compatible)
e.tts = e.tts || {};
e.tts.currentProvider = 'OpenAI Compatible';
e.tts['OpenAI Compatible'] = Object.assign({}, e.tts['OpenAI Compatible'], { provider_endpoint: 'http://127.0.0.1:7861/v1/audio/speech', model: 'tts-1' });
if (e.tts.auto_generation === undefined) e.tts.auto_generation = true;
out.push('TTS=Chatterbox @7861');

// STT (KoboldCpp Whisper)
e.speech_recognition = e.speech_recognition || {};
e.speech_recognition.currentProvider = 'KoboldCpp';
e.speech_recognition.KoboldCpp = e.speech_recognition.KoboldCpp || {};
out.push('STT=KoboldCpp Whisper');

// Images via swap proxy
e.sd = e.sd || {};
e.sd.source = 'comfy';
e.sd.comfy_url = 'http://127.0.0.1:8190';
if (!e.sd.comfy_workflow || !String(e.sd.comfy_workflow).startsWith('lt_scene_')) e.sd.comfy_workflow = 'lt_scene_fast.json';
if (!e.sd.negative_prompt) e.sd.negative_prompt = 'lowres, bad anatomy, bad hands, text, watermark';
out.push('IMG=ComfyUI via proxy @8190');

// cloud helpers off in the local mode
if (e.translate && e.translate.auto_mode && e.translate.auto_mode !== 'none') { e.translate.auto_mode = 'none'; out.push('auto-translate off'); }
if (e.caption && e.caption.source === 'multimodal' && !['koboldcpp', 'ollama', 'llamacpp', 'ooba', 'custom'].includes(e.caption.multimodal_api)) { e.caption.source = 'local'; out.push('cloud captions off'); }

const tmp = settingsPath + '.lt-tmp';
fs.writeFileSync(tmp, JSON.stringify(s, null, 4), 'utf8');
fs.renameSync(tmp, settingsPath);
console.log('SillyTavern fully local: ' + out.join(' | '));
