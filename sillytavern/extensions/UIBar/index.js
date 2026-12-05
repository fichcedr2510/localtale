// UI Bar: group Quick Reply rows into dark panels, enlarge send/mic/call.
// Additive only — does not edit ST core or Quick Reply set JSON.
(function (root) {
  'use strict';

  const GROUPS = {
    g1: {
      id: 'g1',
      label: 'Utility',
      size: 'compact',
      keys: [
        'help', 'new chat', 'match ui to background',
        'image gen on', 'image gen off', 'image gen',
      ],
    },
    g2: {
      id: 'g2',
      label: 'Chat',
      size: 'primary',
      keys: ['continue', 'status', 'options', 'slower', 'talk more', 'recap'],
    },
    g3: {
      id: 'g3',
      label: 'Scene',
      size: 'primary',
      keys: [
        'more dialogue', 'scene change', 'short replies', 'detailed',
        'new character', 'scene image', 'plot twist', 'retry differently',
      ],
    },
    g4: {
      id: 'g4',
      label: 'Actions',
      size: 'large',
      keys: ['explore', 'look around', 'talk', 'rest', 'inventory', 'pose image'],
    },
    g5: {
      id: 'g5',
      label: 'Voice',
      size: 'compact',
      keys: [
        'speaker', 'delivery', 'voices', 'stats',
        'voice', 'female/male voice', 'male voice',
        'tracker',
      ],
    },
  };

  // Longer keys first so a longer label wins over a shorter one it contains.
  const KEY_INDEX = [];
  Object.values(GROUPS).forEach((g) => {
    g.keys.forEach((k) => KEY_INDEX.push({ key: k, group: g.id, len: k.length }));
  });
  KEY_INDEX.sort((a, b) => b.len - a.len || a.key.localeCompare(b.key));

  function normalize(s) {
    if (s == null) return '';
    let t = String(s);
    // strip emoji and other symbols, keep letters, numbers, &, /, -
    t = t.replace(/[\u{1F000}-\u{1FFFF}]/gu, ' ');
    t = t.replace(/[\u2600-\u27BF]/g, ' ');
    t = t.replace(/[\uFE0E\uFE0F\u200D]/g, '');
    t = t.replace(/[^\p{L}\p{N}&+/\- ]+/gu, ' ');
    t = t.replace(/\s+/g, ' ').trim().toLowerCase();
    return t;
  }

  function matchGroup(label, title) {
    const texts = [normalize(label), normalize(title)].filter(Boolean);
    for (const text of texts) {
      for (const row of KEY_INDEX) {
        if (text === row.key || text.endsWith(' ' + row.key) || text.startsWith(row.key + ' ')) {
          return row.group;
        }
      }
    }
    return null;
  }

  function buttonLabel(el) {
    if (!el) return '';
    const lbl = el.querySelector && el.querySelector('.qr--button-label');
    const raw = (lbl && lbl.textContent) || el.textContent || '';
    return String(raw).replace(/\s+/g, ' ').trim();
  }

  function buttonTitle(el) {
    return (el && (el.getAttribute('title') || el.title)) || '';
  }

  function voteGroup(buttons) {
    const votes = { g1: 0, g2: 0, g3: 0, g4: 0, g5: 0 };
    const assigned = [];
    buttons.forEach((b) => {
      const g = matchGroup(buttonLabel(b), buttonTitle(b));
      assigned.push(g);
      if (g) votes[g] += 1;
    });
    // Inherit from siblings for leftover / ambiguous labels ("Auto").
    const winner = Object.keys(votes).sort((a, b) => votes[b] - votes[a] || a.localeCompare(b))[0];
    const top = votes[winner] || 0;
    if (top > 0) {
      for (let i = 0; i < assigned.length; i++) {
        if (!assigned[i]) assigned[i] = winner;
      }
    }
    return { votes, assigned, winner: top > 0 ? winner : null, count: buttons.length };
  }

  function classifyButtons(items) {
    // items: [{label, title}]
    const fake = items.map((it) => ({
      querySelector: () => (it.label != null ? { textContent: it.label } : null),
      textContent: it.label || '',
      getAttribute: (k) => (k === 'title' ? it.title || '' : ''),
      title: it.title || '',
    }));
    return voteGroup(fake);
  }

  const API = { normalize, matchGroup, voteGroup, classifyButtons, buttonLabel, GROUPS, KEY_INDEX };

  if (typeof module === 'object' && module.exports) {
    module.exports = API;
    return;
  }

  if (root.__uibarLoaded) return;
  root.__uibarLoaded = true;
  root.uiBarGroups = API;

  const GROUP_ORDER = ['g1', 'g4', 'g5', 'g2', 'g3'];
  let busy = false;
  let timer = 0;
  let observer = null;

  function topSets(bar) {
    return Array.from(bar.children).filter((el) => el.classList && el.classList.contains('qr--buttons'));
  }

  function buttonsOf(setEl) {
    return Array.from(setEl.querySelectorAll('.qr--button'));
  }

  function ensureGroup(bar, id) {
    let el = bar.querySelector(':scope > .uibar-group[data-uibar="' + id + '"]');
    if (!el) {
      el = document.createElement('div');
      el.className = 'uibar-group uibar-' + id + ' qr--buttons';
      el.setAttribute('data-uibar', id);
      el.setAttribute('data-label', GROUPS[id].label);
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', GROUPS[id].label);
    }
    return el;
  }

  function alreadyGrouped(bar) {
    const groups = Array.from(bar.querySelectorAll(':scope > .uibar-group'));
    if (groups.length < 2) return false;
    // Consider grouped if every visible qr button lives in a uibar-group.
    const loose = bar.querySelectorAll('.qr--button');
    for (const b of loose) {
      if (!b.closest('.uibar-group')) return false;
    }
    return groups.some((g) => g.querySelector('.qr--button'));
  }

  function clearEmpty(bar) {
    Array.from(bar.querySelectorAll('.uibar-group, :scope > .qr--buttons')).forEach((el) => {
      if (el.id === 'qr--popoutTrigger') return;
      if (el.classList.contains('uibar-group')) return;
      if (!el.querySelector('.qr--button') && !el.childElementCount) el.remove();
    });
  }

  function groupBar() {
    const bar = document.getElementById('qr--bar');
    if (!bar) return false;
    const allButtons = Array.from(bar.querySelectorAll('.qr--button'));
    if (!allButtons.length) return false;

    // If each original set already maps to one group, just stamp and wrap the set.
    const sets = topSets(bar).filter((s) => !s.classList.contains('uibar-group'));
    const plan = new Map(); // groupId -> buttons[]
    GROUP_ORDER.forEach((id) => plan.set(id, []));
    const leftovers = [];

    if (sets.length) {
      sets.forEach((setEl) => {
        const btns = buttonsOf(setEl);
        if (!btns.length) return;
        const res = voteGroup(btns);
        btns.forEach((b, i) => {
          const g = res.assigned[i];
          if (g && plan.has(g)) plan.get(g).push(b);
          else leftovers.push(b);
        });
      });
    } else {
      allButtons.forEach((b) => {
        const g = matchGroup(buttonLabel(b), buttonTitle(b));
        if (g && plan.has(g)) plan.get(g).push(b);
        else leftovers.push(b);
      });
      // leftover inherit if almost all others are in one group — already handled per-set
    }

    // If nothing matched, leave the bar alone (graceful fallback).
    const matched = GROUP_ORDER.reduce((n, id) => n + plan.get(id).length, 0);
    if (!matched) return false;

    busy = true;
    try {
      const pop = bar.querySelector('#qr--popoutTrigger, .qr--popoutTrigger, #qr--popout');
      GROUP_ORDER.forEach((id) => {
        const list = plan.get(id);
        const wrap = ensureGroup(bar, id);
        if (!list.length) {
          if (wrap.parentElement) wrap.remove();
          return;
        }
        if (wrap.parentElement !== bar) bar.appendChild(wrap);
        list.forEach((b) => {
          if (b.parentElement !== wrap) wrap.appendChild(b);
        });
      });
      // Keep unmatched buttons in a plain leftover panel so they stay visible.
      if (leftovers.length) {
        let other = bar.querySelector(':scope > .uibar-group[data-uibar="other"]');
        if (!other) {
          other = document.createElement('div');
          other.className = 'uibar-group uibar-other qr--buttons';
          other.setAttribute('data-uibar', 'other');
          other.setAttribute('data-label', '');
          other.setAttribute('role', 'group');
        }
        if (other.parentElement !== bar) bar.appendChild(other);
        leftovers.forEach((b) => {
          if (b.parentElement !== other) other.appendChild(b);
        });
      }
      // Drop now-empty original set shells (not our groups).
      Array.from(bar.children).forEach((el) => {
        if (el === pop) return;
        if (el.classList.contains('uibar-group')) return;
        if (el.classList.contains('qr--buttons') && !el.querySelector('.qr--button')) el.remove();
      });
      if (pop && pop.parentElement === bar) bar.appendChild(pop);
    } finally {
      busy = false;
    }
    return true;
  }

  function clusterSend() {
    const right = document.getElementById('rightSendForm');
    if (!right) return;
    right.classList.add('uibar-send-cluster');
    const send = document.getElementById('send_but');
    const mic = document.getElementById('microphone_button');
    const call = document.getElementById('cm_btn');
    // Keep CallMode's preferred parent (rightSendForm). Only re-order visually via CSS.
    // If the call button landed on send_form instead, move it next to send.
    if (call && send && send.parentElement === right && call.parentElement !== right) {
      right.insertBefore(call, send);
    }
    if (mic && send && send.parentElement === right && mic.parentElement !== right) {
      right.insertBefore(mic, right.firstChild);
    }
  }

  function apply() {
    if (busy) return;
    try {
      groupBar();
      clusterSend();
      document.body && document.body.classList.add('uibar-on');
    } catch (e) {}
  }

  function kick() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(apply, 40);
  }

  function wire() {
    const start = () => {
      const bar = document.getElementById('qr--bar');
      if (!document.body) return setTimeout(start, 400);
      if (!observer) {
        observer = new MutationObserver(() => { if (!busy) kick(); });
        observer.observe(document.body, { childList: true, subtree: true });
      }
      kick();
      if (!bar) setTimeout(start, 800);
    };
    start();
    window.addEventListener('resize', kick);
    try {
      const c = (root.SillyTavern && root.SillyTavern.getContext && root.SillyTavern.getContext()) || null;
      if (c && c.eventSource && c.event_types) {
        const ev = c.event_types;
        ['APP_READY', 'CHAT_CHANGED', 'CHARACTER_CHANGED', 'SETTINGS_UPDATED', 'EXTENSIONS_FIRST_LOAD'].forEach((k) => {
          if (ev[k]) c.eventSource.on(ev[k], kick);
        });
      }
    } catch (e) {}
  }

  root.uiBarLayout = () => {
    apply();
    const bar = document.getElementById('qr--bar');
    const groups = bar ? Array.from(bar.querySelectorAll(':scope > .uibar-group')).map((g) => ({
      id: g.getAttribute('data-uibar'),
      count: g.querySelectorAll('.qr--button').length,
      labels: Array.from(g.querySelectorAll('.qr--button')).map(buttonLabel),
    })) : [];
    return { groups, send: !!document.getElementById('send_but'), mic: !!document.getElementById('microphone_button'), call: !!document.getElementById('cm_btn') };
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})(typeof window !== 'undefined' ? window : globalThis);
