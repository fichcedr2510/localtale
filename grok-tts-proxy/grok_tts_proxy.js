// Grok TTS proxy for SillyTavern ("OpenAI Compatible" TTS provider).
// Translates POST /v1/audio/speech {model, voice, input, speed} -> xAI POST /v1/tts {text, voice_id, language, speed}.
// No dependencies (Node 18 or newer). Key: environment variable XAI_API_KEY only. Never write the key to a file.
// License: AGPL-3.0 (see LICENSE in this folder). This file is not under the repository MIT license.
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = Number(process.env.GROK_TTS_PORT || 7861);
const LANG = process.env.GROK_TTS_LANG || 'en';
function key() { return String(process.env.XAI_API_KEY || '').trim(); }
const VOICES = ['eve', 'ara', 'celeste', 'aurora', 'liora', 'luna', 'iris', 'carina'];
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

// --- cost tracking + Windows toast ---
const PRICE_PER_CHAR_USD = 15 / 1e6;           // xAI TTS: $15 per 1M characters
const EUR_PER_USD = Number(process.env.EUR_PER_USD || 0.86); // approx. rate, adjust if needed
const usageFile = path.join(__dirname, 'usage.json');
let usage = { chars: 0, lastStep: 0 };
try { usage = Object.assign(usage, JSON.parse(fs.readFileSync(usageFile, 'utf8'))); } catch {}
const eur = c => c * PRICE_PER_CHAR_USD * EUR_PER_USD;
const stepOf = e => e < 1 ? Math.floor(e * 10) : 10 + Math.floor(e) - 1; // every 0.10 EUR below 1 EUR, then every full EUR
function toast(title, msg) {
  const ps = `[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null;` +
    `$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);` +
    `$t=$x.GetElementsByTagName('text');$t.Item(0).AppendChild($x.CreateTextNode('${title}'))|Out-Null;$t.Item(1).AppendChild($x.CreateTextNode('${msg}'))|Out-Null;` +
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
  try { require('child_process').spawn('powershell', ['-NoProfile', '-Command', ps], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch (e) { log('toast failed', e.message); }
}
function addUsage(chars) {
  usage.chars += chars;
  const e = eur(usage.chars), step = stepOf(e);
  if (step > usage.lastStep) {
    usage.lastStep = step;
    const msg = `Spent so far: ${e.toFixed(2)} EUR (${usage.chars.toLocaleString('en-US')} characters)`;
    log('COST', msg); toast('Grok TTS cost', msg);
  }
  try { fs.writeFileSync(usageFile, JSON.stringify(usage)); } catch {}
}

if (process.argv.includes('--toast-test')) { toast('Grok TTS cost', 'Test: notifications work'); setTimeout(() => process.exit(0), 3000); } else http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: 'grok-tts', object: 'model' }] }));
  }
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/health'))) {
    res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('grok tts proxy ok, key ' + (key() ? 'set' : 'MISSING') + ', used ' + eur(usage.chars).toFixed(3) + ' EUR (' + usage.chars + ' chars)');
  }
  if (req.method !== 'POST' || !req.url.startsWith('/v1/audio/speech')) { res.writeHead(404); return res.end('not found'); }
  let body = '';
  req.on('data', c => body += c);
  req.on('end', async () => {
    try {
      const j = JSON.parse(body || '{}');
      const text = String(j.input || '').trim();
      if (!text) { res.writeHead(400); return res.end('empty input'); }
      const k = key(); if (!k) { res.writeHead(500); return res.end('XAI_API_KEY is not set'); }
      const speed = Math.min(1.5, Math.max(0.7, Number(j.speed) || 1));
      const payload = { text, voice_id: String(j.voice || 'eve').toLowerCase(), language: LANG, speed, output_format: { codec: 'mp3', sample_rate: 24000 } };
      const t0 = Date.now();
      const r = await fetch('https://api.x.ai/v1/tts', { method: 'POST', headers: { 'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const buf = Buffer.from(await r.arrayBuffer());
      if (!r.ok) { log('xAI error', r.status, buf.toString().slice(0, 300)); res.writeHead(r.status, { 'Content-Type': 'text/plain' }); return res.end(buf); }
      addUsage(text.length);
      log(`ok ${payload.voice_id} ${text.length} chars ${Date.now() - t0} ms, total ${eur(usage.chars).toFixed(3)} EUR`);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length }); res.end(buf);
    } catch (e) { log('error', e.message); res.writeHead(500); res.end(String(e.message)); }
  });
}).listen(PORT, '127.0.0.1', () => log(`Grok TTS proxy on http://127.0.0.1:${PORT}/v1/audio/speech (lang ${LANG}, key ${key() ? 'set' : 'MISSING'})`));
