// VoiceCast: per-speaker voices for "OpenAI Compatible" TTS. Only rewrites the `voice` field of /api/openai/custom/generate-voice.
import * as C from './voicecast_core.js';
import * as VC from './voice_ctl.js';
import { quickReplyApi } from '../../quick-reply/index.js';
const BASE = new URL('.', import.meta.url).href;
(async () => {
  let conf = {}; try { conf = await (await fetch(BASE + 'config.json?t=' + Date.now(), { cache: 'no-store' })).json(); } catch { }
  if (conf.enabled === false) return; // disabled: no hooks, no buttons, zero effect
  const cfg = Object.assign({}, C.PROFILES[conf.profile || 'default'], conf.overrides || {});
  const ctx = () => SillyTavern.getContext();
  const es = ctx().extensionSettings; es.voicecast = es.voicecast || { cards: {} }; const S = es.voicecast;
  const LS = 'voicecast_state_v1'; const state = Object.assign({ forced: 'auto', gender: 'auto' }, JSON.parse(localStorage.getItem(LS) || '{}'));
  const saveState = () => { localStorage.setItem(LS, JSON.stringify(state)); paint(); };
  const card = () => { const c = ctx(); const ch = c.characters[c.characterId]; return ch ? { key: ch.avatar, name: ch.name, world: ch.data?.extensions?.world } : null; };
  async function chars() {
    const cd = card(); if (!cd) return {};
    let e = S.cards[cd.key];
    if (!e) {
      e = S.cards[cd.key] = { chars: {} };
      if (cd.world) try { const r = await fetch('/api/worldinfo/get', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ name: cd.world }) }); if (r.ok) e.chars = C.seedFromLore(Object.values((await r.json()).entries || {})); } catch { }
      ctx().saveSettingsDebounced();
    }
    for (const [n, v] of Object.entries(conf.voices || {})) { const k = C.findChar(e.chars, n) || Object.keys(e.chars).find(x => x.toLowerCase().includes(String(n).toLowerCase())); if (k) { e.chars[k].voice = v; if (!C.isMale(v)) e.chars[k].gender = 'female'; else { e.chars[k].gender = 'male'; e.chars[k].whitelist = true; } } } // fixed per-character voices from config.json
    return e.chars;
  }
  function narratorVoice() {
    const t = ctx().extensionSettings.tts || {}; const m = (t['OpenAI Compatible'] || {}).voiceMap || {}; const n = card()?.name;
    let v = m[n]; if (!v || v === '[Default Voice]') v = m['[Default Voice]']; return v || 'eve';
  }
  // --- fetch hook (OpenAI Compatible TTS only)
  const orig = window.fetch.bind(window);
  window.fetch = async function (url, opts) {
    try {
      if (String(url).includes('/api/openai/custom/generate-voice') && opts && typeof opts.body === 'string') {
        const b = JSON.parse(opts.body); const ch = await chars();
        const r = C.resolveVoice({ chunk: b.input, chars: ch, cfg, state, narratorVoice: narratorVoice(), cardName: card()?.name });
        (window.voiceCastLog = window.voiceCastLog || []).push({ at: Date.now(), speaker: r.speaker, role: r.role, from: b.voice, to: r.voice });
        b.voice = r.voice;
        try { const ctl = VC.loadCtl(); b.speed = Math.min(1.5, Math.max(0.7, Number(ctl.speed) || 1)); b.voice_ctl = { expressiveness: ctl.expressiveness, tags: ctl.tags }; } catch (e) {}
        opts = Object.assign({}, opts, { body: JSON.stringify(b) });
      }
    } catch (e) { console.warn('[VoiceCast] passthrough', e); }
    return orig(url, opts);
  };
  window.voiceCastResolve = async (text) => C.resolveVoice({ chunk: text, chars: await chars(), cfg, state, narratorVoice: narratorVoice(), cardName: card()?.name });
  // --- learn new speakers from AI replies
  const { eventSource, event_types } = ctx();
  eventSource.on(event_types.MESSAGE_RECEIVED, async (id) => { try { const m = ctx().chat[id]; if (!m || m.is_user) return; const ch = await chars(); if (C.learn(ch, m.mes).length) ctx().saveSettingsDebounced(); } catch { } });
  eventSource.on(event_types.CHAT_CHANGED, () => { chars(); paint(); });
  // --- buttons: QR set "Voice" (normal Quick Reply buttons -> same row/collapse rules as all others)
  const LBL_S = '🗣 Speaker', LBL_G = '♀/♂ Voice';
  const isMain = (conf.profile || 'default') === 'strict'; // strict profile: male voices only for starred characters
  const gLabel = () => state.gender === 'male' ? '♂ Male' : state.gender === 'female' ? '♀ Only' : (isMain ? '♀ Auto' : '♀♂ Auto');
  const sLabel = () => state.forced === 'auto' ? '🗣 Auto' : state.forced === 'narrator' ? '🗣 Narrator' : '🗣 ' + state.forced.replace(/^(char|voice):/, '');
  function paint() {
    for (const b of document.querySelectorAll('#qr--bar .qr--button')) {
      const l = b.querySelector('.qr--button-label') || b; const tx = l.textContent.trim();
      if (tx.startsWith('🗣')) { if (tx !== sLabel()) l.textContent = sLabel(); }
      else if (tx.startsWith('♀') || tx.startsWith('♂')) { if (tx !== gLabel()) l.textContent = gLabel(); }
    }
  }
  new MutationObserver(() => paint()).observe(document.body, { childList: true, subtree: true });
  const { SlashCommandParser, SlashCommand } = ctx();
  SlashCommandParser.addCommandObject(SlashCommand.fromProps({ name: 'vc-speaker', helpString: 'VoiceCast: open speaker picker', callback: () => { openPicker(); return ''; } }));
  SlashCommandParser.addCommandObject(SlashCommand.fromProps({ name: 'vc-gender', helpString: 'VoiceCast: switch voice gender mode', callback: () => { cycleGender(); return ''; } }));
  function cycleGender() { state.gender = isMain ? (state.gender === 'male' ? 'auto' : 'male') : (state.gender === 'female' ? 'auto' : 'female'); saveState(); toastr.info('Voice: ' + gLabel(), '', { timeOut: 1500 }); }
  setTimeout(async () => {
    try {
      const api = quickReplyApi; if (!api) return;
      if (!api.getSetByName('Voice')) { await api.createSet('Voice', { disableSend: false, placeBeforeInput: false, injectInput: false }); api.createQuickReply('Voice', LBL_S, { message: '/vc-speaker', title: 'Choose who speaks / which voice for the next replies' }); api.createQuickReply('Voice', LBL_G, { message: '/vc-gender', title: isMain ? 'Manual male voice for male/unknown characters (narrator stays female)' : 'Switch male voices on/off' }); }
      if (!api.listGlobalSets().includes('Voice')) api.addGlobalSet('Voice', true);
      paint();
    } catch (e) { console.warn('[VoiceCast] QR setup', e); }
  }, 1500);
  // --- picker overlay (touch-friendly, 44px rows)
  async function openPicker() {
    document.getElementById('vc_overlay')?.remove();
    document.getElementById('vc_ctl_overlay')?.remove();
    const ch = await chars(); const o = document.createElement('div'); o.id = 'vc_overlay';
    const row = (label, val, extra = '') => `<div class="vc_row"><button class="vc_pick ${state.forced === val ? 'vc_on' : ''}" data-v="${val}">${label}</button>${extra}</div>`;
    let h = `<div class="vc_box"><div class="vc_head">Speaker for next replies<button class="vc_close" title="Close">✕</button></div>` + row('Auto (detect)', 'auto') + row('Narrator', 'narrator');
    for (const [n, c] of Object.entries(ch)) {
      const g = c.gender === 'male' ? '♂' : c.gender === 'female' ? '♀' : '?';
      const star = isMain && c.gender !== 'female' ? `<button class="vc_star ${c.whitelist ? 'vc_on' : ''}" data-n="${n}" title="Allow male voice automatically for this character">★</button>` : '';
      h += row(`${g} ${n}`, 'char:' + n, star);
    }
    h += `<div class="vc_head2">Voices</div><div class="vc_voices">` + [...C.FEMALE, ...C.MALE].map(v => `<button class="vc_pick ${state.forced === 'voice:' + v ? 'vc_on' : ''}" data-v="voice:${v}">${C.isMale(v) ? '♂' : '♀'} ${v}</button>`).join('') + `</div><button class="vc_gender">${gLabel()}</button></div>`;
    o.innerHTML = h; document.body.appendChild(o);
    // iPad/iPhone: no keyboard behind the picker, own scrolling (ST touch handlers must not see it), fit the visible viewport
    try { document.activeElement?.blur?.(); } catch { } setTimeout(() => { try { document.activeElement?.blur?.(); } catch { } }, 80);
    for (const evn of ['touchstart', 'touchmove', 'wheel']) o.addEventListener(evn, e => e.stopPropagation(), { passive: true });
    const box = o.querySelector('.vc_box'); const fit = () => { if (!document.body.contains(o)) return window.visualViewport?.removeEventListener('resize', fit); const vh = window.visualViewport?.height || window.innerHeight; box.style.maxHeight = Math.max(240, vh - 40) + 'px'; }; fit(); window.visualViewport?.addEventListener('resize', fit);
    o.addEventListener('click', ev => {
      const t = ev.target.closest('button'); if (ev.target === o || t?.classList.contains('vc_close')) return o.remove(); if (!t) return;
      if (t.classList.contains('vc_pick')) { state.forced = t.dataset.v; saveState(); o.remove(); toastr.info('Speaker: ' + sLabel().slice(3), '', { timeOut: 1500 }); }
      else if (t.classList.contains('vc_star')) { const c = ch[t.dataset.n]; c.whitelist = !c.whitelist; t.classList.toggle('vc_on', c.whitelist); ctx().saveSettingsDebounced(); }
      else if (t.classList.contains('vc_gender')) { cycleGender(); t.textContent = gLabel(); }
    });
  }
  
  // --- Voice delivery controls (speed / expressiveness / tags) ---
  function applySpeechPrompt() {
    try {
      const ctl = VC.loadCtl();
      const guide = VC.speechGuide(ctl);
      const c = ctx();
      if (typeof c.setExtensionPrompt === 'function') c.setExtensionPrompt('voicecast_speech', guide, 1, 0, true, 'system');
    } catch (e) { console.warn('[VoiceCast] speech prompt', e); }
  }
  function openCtlPanel() {
    document.getElementById('vc_ctl_overlay')?.remove();
    document.getElementById('vc_overlay')?.remove();
    const ctl = VC.loadCtl();
    const o = document.createElement('div'); o.id = 'vc_ctl_overlay';
    const tagKeys = ['whisper','soft','loud','laugh','sigh','breath','pause'];
    const tagLab = { whisper:'Whisper', soft:'Soft', loud:'Loud', laugh:'Laugh', sigh:'Sigh', breath:'Breath', pause:'Pause' };
    o.innerHTML = '<div class="vc_ctl_box" role="dialog" aria-label="Voice delivery"><div class="vc_ctl_head"><span>Voice delivery</span><button type="button" class="vc_ctl_x" title="Close">\u2715</button></div>'
      + '<label>Speed <span id="vc_ctl_spd_v">' + Number(ctl.speed).toFixed(2) + '</span> (API 0.7\u20131.5)</label>'
      + '<input id="vc_ctl_spd" type="range" min="0.7" max="1.5" step="0.05" value="' + ctl.speed + '">'
      + '<label>Expressiveness (how often the AI may use speech tags)</label>'
      + '<select id="vc_ctl_expr"><option value="off">Off</option><option value="low">Low</option><option value="med">Medium</option><option value="high">High</option></select>'
      + '<label>Allowed tags</label><div class="vc_ctl_tags">' + tagKeys.map(k => '<label><input type="checkbox" data-tag="' + k + '"' + (ctl.tags[k] !== false ? ' checked' : '') + '>' + tagLab[k] + '</label>').join('') + '</div>'
      + '<p class="vc_ctl_note">API supports: voice, speed, and tags in text ([laugh], [breath], &lt;whisper&gt;\u2026&lt;/whisper&gt;, &lt;soft&gt;\u2026). No separate emotion parameter. Use whisper only when it fits the scene.</p>'
      + '<button type="button" class="vc_ctl_save">Save</button></div>';
    document.body.appendChild(o);
    o.querySelector('#vc_ctl_expr').value = ctl.expressiveness || 'med';
    o.querySelector('#vc_ctl_spd').oninput = (e) => { o.querySelector('#vc_ctl_spd_v').textContent = Number(e.target.value).toFixed(2); };
    const close = () => o.remove();
    o.addEventListener('click', (ev) => { if (ev.target === o || ev.target.classList.contains('vc_ctl_x')) close(); });
    for (const evn of ['touchstart','touchmove','wheel']) o.addEventListener(evn, e => { if (e.target === o) e.stopPropagation(); }, { passive: true });
    o.querySelector('.vc_ctl_box').addEventListener('touchmove', e => e.stopPropagation(), { passive: true });
    o.querySelector('.vc_ctl_save').onclick = () => {
      const next = VC.loadCtl();
      next.speed = Number(o.querySelector('#vc_ctl_spd').value) || 1;
      next.expressiveness = o.querySelector('#vc_ctl_expr').value;
      next.tags = next.tags || {};
      o.querySelectorAll('[data-tag]').forEach(el => { next.tags[el.dataset.tag] = !!el.checked; });
      VC.saveCtl(next); applySpeechPrompt(); close();
      toastr.info('Voice delivery saved (speed ' + next.speed.toFixed(2) + ', ' + next.expressiveness + ')', '', { timeOut: 2200 });
    };
  }

  // --- Speaker→voice mapping settings (2026-10-30) ---
  async function openMapPanel() {
    document.getElementById('vc_map_overlay')?.remove();
    document.getElementById('vc_overlay')?.remove();
    document.getElementById('vc_ctl_overlay')?.remove();
    const ch = await chars();
    const o = document.createElement('div'); o.id = 'vc_map_overlay';
    const voices = [...C.FEMALE, ...C.MALE];
    const opt = (cur) => '<option value="">Auto</option>' + voices.map(v => {
      const g = C.isMale(v) ? '♂' : '♀';
      const sel = cur === v ? ' selected' : '';
      return `<option value="${v}"${sel}>${g} ${v}</option>`;
    }).join('');
    let rows = '';
    for (const [n, c] of Object.entries(ch)) {
      const g = c.gender === 'male' ? '♂' : c.gender === 'female' ? '♀' : '?';
      rows += `<div class="vc_map_row"><span class="vc_map_name">${g} ${n}</span><select class="vc_map_sel" data-n="${n}">${opt(c.voice || '')}</select></div>`;
    }
    if (!rows) rows = '<p class="vc_map_note">No speakers on this card yet. They appear as the chat names them.</p>';
    o.innerHTML = `<div class="vc_map_box" role="dialog" aria-label="Speaker voices"><div class="vc_map_head"><span>Speaker voices</span><button type="button" class="vc_map_x" title="Close">✕</button></div>`
      + `<p class="vc_map_note">Narrator (ST voice map): <b>${narratorVoice()}</b> — change via TTS settings.</p>`
      + rows
      + `<button type="button" class="vc_map_delivery">Open delivery…</button></div>`;
    document.body.appendChild(o);
    try { document.activeElement?.blur?.(); } catch { }
    for (const evn of ['touchstart', 'touchmove', 'wheel']) o.addEventListener(evn, e => e.stopPropagation(), { passive: true });
    const box = o.querySelector('.vc_map_box');
    const fit = () => { if (!document.body.contains(o)) return window.visualViewport?.removeEventListener('resize', fit); const vh = window.visualViewport?.height || window.innerHeight; box.style.maxHeight = Math.max(240, vh - 40) + 'px'; };
    fit(); window.visualViewport?.addEventListener('resize', fit);
    const close = () => o.remove();
    o.addEventListener('click', (ev) => { if (ev.target === o || ev.target.classList.contains('vc_map_x')) close(); });
    o.querySelectorAll('.vc_map_sel').forEach(sel => {
      sel.addEventListener('change', () => {
        const n = sel.dataset.n; const v = sel.value;
        if (!ch[n]) return;
        if (v) { ch[n].voice = v; if (!C.isMale(v)) ch[n].gender = ch[n].gender === 'male' ? 'male' : (ch[n].gender || 'female'); }
        else { delete ch[n].voice; }
        ctx().saveSettingsDebounced();
        toastr.info(v ? `${n} → ${v}` : `${n} → Auto`, '', { timeOut: 1400 });
      });
    });
    o.querySelector('.vc_map_delivery').onclick = () => { close(); openCtlPanel(); };
  }

  // --- Optional chat stats panel ---
  let statsTimer = null;
  function renderStats() {
    const el = document.getElementById('vc_stats'); if (!el) return;
    const log = (window.voiceCastLog || []).slice(-12).reverse();
    const body = el.querySelector('.vc_stats_body');
    if (!log.length) { body.innerHTML = '<div class="vc_stats_empty">No voice events yet.</div>'; return; }
    body.innerHTML = log.map(e => {
      const t = new Date(e.at || Date.now());
      const hh = String(t.getHours()).padStart(2, '0');
      const mm = String(t.getMinutes()).padStart(2, '0');
      const ss = String(t.getSeconds()).padStart(2, '0');
      return `<div class="vc_stats_row"><span class="vc_stats_t">${hh}:${mm}:${ss}</span> <b>${e.speaker || '?'}</b> <span class="vc_stats_role">${e.role || ''}</span> → ${e.to || e.voice || '?'}</div>`;
    }).join('');
  }
  function openStats() {
    document.getElementById('vc_stats')?.remove();
    clearInterval(statsTimer); statsTimer = null;
    const el = document.createElement('div'); el.id = 'vc_stats';
    el.innerHTML = `<div class="vc_stats_head"><span>VoiceCast stats</span><button type="button" class="vc_stats_x" title="Close">✕</button></div><div class="vc_stats_body"></div>`;
    document.body.appendChild(el);
    el.querySelector('.vc_stats_x').onclick = () => { clearInterval(statsTimer); statsTimer = null; el.remove(); };
    renderStats();
    statsTimer = setInterval(renderStats, 2000);
  }
  function toggleStats() {
    if (document.getElementById('vc_stats')) { clearInterval(statsTimer); statsTimer = null; document.getElementById('vc_stats').remove(); }
    else openStats();
  }
  window.voiceCastOpenMap = openMapPanel;
  window.voiceCastToggleStats = toggleStats;

  window.voiceCastOpenCtl = openCtlPanel;
  SlashCommandParser.addCommandObject(SlashCommand.fromProps({ name: 'vc-ctl', helpString: 'VoiceCast: open voice delivery controls (speed, expressiveness, tags)', callback: () => { openCtlPanel(); return ''; } }));
  SlashCommandParser.addCommandObject(SlashCommand.fromProps({ name: 'vc-map', helpString: 'VoiceCast: edit speaker to voice mapping', callback: () => { openMapPanel(); return ''; } }));
  SlashCommandParser.addCommandObject(SlashCommand.fromProps({ name: 'vc-stats', helpString: 'VoiceCast: toggle chat voice stats panel', callback: () => { toggleStats(); return ''; } }));
  setTimeout(async () => {
    try {
      const api = quickReplyApi; if (!api) return;
      if (api.getSetByName('Voice')) {
        try {
          if (!window.__vcDeliveryOnce) {
            window.__vcDeliveryOnce = true;
            const set = api.getSetByName('Voice');
            const list = (set && set.qrList) ? set.qrList : [];
            const has = list.some(q => /Delivery/i.test(String(q.label || '')));
            if (!has) api.createQuickReply('Voice', '\uD83C\uDF9B Delivery', { message: '/vc-ctl', title: 'Voice delivery: speed, expressiveness, allowed speech tags' });
            const hasMap = list.some(q => /Voices|vc-map/i.test(String(q.label || q.message || '')));
            if (!hasMap) api.createQuickReply('Voice', 'Voices', { message: '/vc-map', title: 'Edit speaker to voice mapping for this card' });
            const hasStats = list.some(q => /Stats|vc-stats/i.test(String(q.label || q.message || '')));
            if (!hasStats) api.createQuickReply('Voice', 'Stats', { message: '/vc-stats', title: 'Toggle VoiceCast chat stats' });

            else if (list.filter(q => /Delivery/i.test(String(q.label || ''))).length > 1) {
              let keep = true;
              set.qrList = list.filter(q => {
                if (!/Delivery/i.test(String(q.label || ''))) return true;
                if (keep) { keep = false; return true; }
                return false;
              });
              try { if (typeof api.saveSet === 'function') api.saveSet('Voice'); } catch (e2) {}
              try { ctx().saveSettingsDebounced(); } catch (e3) {}
            }
          }
        } catch (e) {}
      }
      applySpeechPrompt();
    } catch (e) { console.warn('[VoiceCast] ctl QR', e); }
  }, 1800);
  applySpeechPrompt();

  console.log('[VoiceCast] ready', conf.profile, cfg);
})();
