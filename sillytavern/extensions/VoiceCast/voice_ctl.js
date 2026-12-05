// Voice delivery controls (speed / expressiveness / tags). Used by VoiceCast UI + fetch hook.
export const CTL_KEY = 'voicecast_ctl_v1';
export const DEFAULT_CTL = {
  speed: 1.0,
  expressiveness: 'med',
  tags: { whisper: true, soft: true, loud: true, laugh: true, sigh: true, breath: true, pause: true }
};

export function loadCtl() {
  try {
    const raw = JSON.parse(localStorage.getItem(CTL_KEY) || '{}');
    return Object.assign({}, DEFAULT_CTL, raw, { tags: Object.assign({}, DEFAULT_CTL.tags, raw.tags || {}) });
  } catch {
    return Object.assign({}, DEFAULT_CTL, { tags: Object.assign({}, DEFAULT_CTL.tags) });
  }
}
export function saveCtl(c) { localStorage.setItem(CTL_KEY, JSON.stringify(c)); }

export function speechGuide(ctl) {
  const e = ctl.expressiveness || 'med';
  if (e === 'off') return 'Voice tags: do not use speech tags like {whisper:}, {soft:}, [laugh], [sigh], [breath] in your replies.';
  const allow = [];
  const t = ctl.tags || {};
  if (t.whisper !== false) allow.push('{whisper: text} only when a character actually whispers');
  if (t.soft !== false) allow.push('{soft: text}');
  if (t.loud !== false) allow.push('{loud: text}');
  if (t.laugh !== false) allow.push('[laugh], [chuckle], [giggle]');
  if (t.sigh !== false) allow.push('[sigh]');
  if (t.breath !== false) allow.push('[breath], [inhale], [exhale]');
  if (t.pause !== false) allow.push('[pause], [long-pause]');
  const dens = e === 'low' ? 'Use tags rarely (at most one short tag every few replies).' : e === 'high' ? 'Use tags freely where emotion fits, still natural.' : 'Use tags when emotion or delivery clearly calls for them.';
  return 'Speech delivery tags for TTS (Grok Voice): ' + dens + ' Allowed: ' + (allow.join('; ') || 'none') + '.' + ' Never make {whisper:} a habitual closing line.';
}
