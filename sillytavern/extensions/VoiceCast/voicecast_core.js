// VoiceCast core (pure, no DOM). Per-speaker voice choice for ST "OpenAI Compatible" TTS (Grok TTS proxy, default port 7861).
export const FEMALE = ['ara', 'eve', 'celeste', 'aurora', 'liora', 'luna', 'iris', 'carina'];
export const MALE = ['leo', 'rex', 'orion', 'atlas'];
export const NARRATOR_NAMES = ['narrator', 'erzähler', 'erzählerin', 'game master', 'spielleiter', 'spielleiterin', 'chronicler', 'chronist', 'system', 'moderator'];
// cfg: { autoMale: 'whitelist'|'all', narratorLockFemale: bool, manualOverridesNarrator: bool }
export const PROFILES = {
  default: { autoMale: 'all', narratorLockFemale: false, manualOverridesNarrator: false },
  // strict: only characters you star get a male voice automatically; narrator always keeps a female voice
  strict: { autoMale: 'whitelist', narratorLockFemale: true, manualOverridesNarrator: false },
};
const hash = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
export const isMale = v => MALE.includes(String(v || '').toLowerCase());
const QUOTE = /["„“”«»]([^"„“”«»]{1,600})["„“”«»]/g;
export const hasSpeech = t => /["„“”«»][^"„“”«»]{2,}["„“”«»]/.test(t);
export const outside = t => t.replace(QUOTE, ' ¦ ');
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

// Seed characters from lorebook entries [{comment, key:[], content}].
// An entry counts as a character when its title does not look like a world/system entry and its text names a gender.
export function seedFromLore(entries) {
  const chars = {};
  for (const e of entries || []) {
    const c = String(e.comment || ''); const body = String(e.content || '');
    if (/^(world|setting|system|location|faction|rules?|the |current|timeline|glossary)/i.test(c)) continue;
    const m = /\b(he|his|him|male|man|boy)\b/i.test(body), f = /\b(she|her|female|woman|girl)\b/i.test(body);
    const gender = m && !f ? 'male' : f && !m ? 'female' : '';
    if (!gender) continue;
    const name = c.replace(/\(.*$/, '').split(/,| and | und |;/)[0].trim();
    if (!name || name.length > 30) continue;
    const aliases = (e.key || []).filter(k => /^[\p{L}-]{3,}$/u.test(k)).map(cap);
    chars[name] = { aliases: [...new Set([name.split(' ')[0], ...aliases])], gender, whitelist: false, src: 'lore' };
  }
  return chars;
}

const STOP = new Set(['Sie', 'Er', 'Es', 'Ich', 'Du', 'Wir', 'Ihr', 'She', 'He', 'It', 'I', 'You', 'We', 'They', 'The', 'Der', 'Die', 'Das', 'Ein', 'Eine', 'A', 'An', 'Und', 'And', 'Then', 'Dann', 'Plötzlich', 'Suddenly', 'Your', 'Dein', 'Deine', 'His', 'Her', 'Sein', 'Seine', 'Ihre']);
const VERB = 'sagt|ruft|flüstert|fragt|murmelt|antwortet|lacht|knurrt|seufzt|grinst|says|said|asks|whispers|shouts|replies|murmurs|laughs|growls|sighs|grins';
// Learn new named speakers from text over time (gender from nearby pronouns; unknown otherwise).
export function learn(chars, text) {
  const o = outside(String(text || '')); const added = [];
  const re = new RegExp(`(?:^|[\\s.,;:!?¦])(\\p{Lu}[\\p{Ll}]{2,}(?: \\p{Lu}[\\p{Ll}]{2,})?)\\s+(?:${VERB})\\b|\\b(?:${VERB})\\s+(\\p{Lu}[\\p{Ll}]{2,})`, 'gu');
  for (const m of o.matchAll(re)) {
    const n = (m[1] || m[2]).trim();
    if (STOP.has(n) || STOP.has(n.split(' ')[0]) || findChar(chars, n)) continue;
    const after = o.slice(m.index, m.index + 160).toLowerCase();
    const g = /\b(he|his|him|er|sein|seine|seinen|ihm)\b/.test(after) ? 'male' : /\b(she|her|hers|ihre|ihren)\b/.test(after) ? 'female' : 'unknown';
    chars[n] = { aliases: [n.split(' ')[0]], gender: g, whitelist: false, src: 'auto' }; added.push(n);
  }
  return added;
}
export function findChar(chars, n) {
  const l = String(n).toLowerCase();
  for (const [k, v] of Object.entries(chars || {})) if (k.toLowerCase() === l || (v.aliases || []).some(a => a.toLowerCase() === l)) return k;
  return null;
}
export function isNarratorName(name, cardName) {
  const l = String(name || '').toLowerCase(); if (!l) return true;
  if (NARRATOR_NAMES.includes(l)) return true;
  const card = String(cardName || '').toLowerCase();
  return !!card && (card === l || card.startsWith(l + ' -') || card.startsWith(l + ' ('));
}
// Which character speaks in this chunk? Name closest before the first quote, else first name after it.
export function detectSpeaker(chunk, chars) {
  const t = String(chunk || ''); if (!hasSpeech(t)) return null;
  const firstQ = t.search(/["„“”«»]/); const o = outside(t);
  let best = null, bestPos = -1, after = null, afterPos = Infinity;
  for (const [k, v] of Object.entries(chars || {})) for (const a of new Set([k, ...(v.aliases || [])])) {
    const re = new RegExp(`(?<![\\p{L}])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'gu');
    for (const m of o.matchAll(re)) { if (m.index < firstQ && m.index > bestPos) { best = k; bestPos = m.index; } if (m.index >= firstQ && m.index < afterPos) { after = k; afterPos = m.index; } }
  }
  // 2026-10-25: prefer the FIRST name in the last sentence before the quote (subject), not the closest one (often the person addressed)
  const pre = o.slice(0, firstQ), cut = Math.max(pre.lastIndexOf('. '), pre.lastIndexOf('! '), pre.lastIndexOf('? '), pre.lastIndexOf('\n'));
  const hits = [];
  for (const [k, v] of Object.entries(chars || {})) for (const a of new Set([k, ...(v.aliases || [])])) { const re = new RegExp(`(?<![\\p{L}])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'gu'); for (const m of pre.matchAll(re)) hits.push([m.index, k]); }
  hits.sort((x, y) => x[0] - y[0]);
  const inLast = hits.find(h => h[0] > cut);
  if (inLast) return inLast[1];
  if (after && afterPos - firstQ < 60) return after;
  return (hits[0] && hits[0][1]) || best || after;
}
const pick = (pool, name, avoid) => { const p = pool.filter(v => v !== avoid); return (p.length ? p : pool)[hash(name) % (p.length ? p.length : pool.length)]; };
// Distinct voices per character: index among same-gender characters (sorted), narrator voice excluded.
const pickU = (pool, name, chars, male, avoid) => { const used = new Set(Object.entries(chars || {}).filter(([n, x]) => n !== name && x && x.voice).map(([, x]) => x.voice)); let p = pool.filter(v => v !== avoid && !used.has(v)); if (!p.length) p = pool.filter(v => v !== avoid); const q = p.length ? p : pool; const names = [...new Set([...Object.keys(chars || {}).filter(n => (chars[n].gender === 'male') === male && chars[n].role !== 'narrator'), name])].sort(); return q[names.indexOf(name) % q.length]; };
// Structural guard: narrator chunks never get a male voice when the lock is on (unless manual override is allowed AND active).
export function guardNarrator(role, voice, narratorFemale, cfg, manualMale) {
  if (role === 'narrator' && cfg.narratorLockFemale && isMale(voice) && !(cfg.manualOverridesNarrator && manualMale)) return narratorFemale;
  return voice;
}
// state: { forced: 'auto'|'narrator'|'char:<name>'|'voice:<id>', gender: 'auto'|'male'|'female' }
export function resolveVoice({ chunk, chars, cfg, state, narratorVoice, cardName }) {
  const st = Object.assign({ forced: 'auto', gender: 'auto' }, state || {});
  const narratorFemale = (cfg.narratorLockFemale && isMale(narratorVoice)) ? FEMALE[0] : (narratorVoice || FEMALE[0]);
  const manualMale = st.gender === 'male', femaleOnly = st.gender === 'female';
  let speaker = detectSpeaker(chunk, chars), role = 'char', forcedVoice = null;
  if (st.forced === 'narrator') speaker = null;
  else if (st.forced.startsWith('char:') && hasSpeech(chunk)) speaker = st.forced.slice(5);
  else if (st.forced.startsWith('voice:')) forcedVoice = st.forced.slice(6);
  if (!speaker || isNarratorName(speaker, cardName) || (chars[speaker] && chars[speaker].role === 'narrator')) role = 'narrator';
  let voice;
  if (role === 'narrator') {
    voice = narratorFemale; // a fixed picker voice is for characters only; narrator keeps its own voice
    if (manualMale && cfg.manualOverridesNarrator) voice = pick(MALE, speaker || 'narrator');
  } else {
    const c = chars[speaker] || { gender: 'unknown' };
    const forcedHere = st.forced === 'char:' + speaker;
    const maleChar = c.gender === 'male' || (manualMale && (c.gender === 'unknown' || forcedHere));
    if (forcedVoice) voice = forcedVoice === narratorFemale ? pickU(isMale(forcedVoice) ? MALE : FEMALE, speaker, chars, isMale(forcedVoice), narratorFemale) : forcedVoice;
    else if (maleChar) {
      const allowed = !femaleOnly && (manualMale || cfg.autoMale === 'all' || c.whitelist === true);
      voice = allowed ? (c.voice && isMale(c.voice) ? c.voice : pickU(MALE, speaker, chars, true, narratorVoice)) : narratorFemale;
    } else voice = c.voice && !isMale(c.voice) ? c.voice : pickU(FEMALE, speaker, chars, false, narratorFemale);
  }
  if (femaleOnly && isMale(voice)) voice = narratorFemale;
  voice = guardNarrator(role, voice, narratorFemale, cfg, manualMale);
  return { voice, role, speaker: speaker || 'narrator' };
}
