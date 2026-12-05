// SceneView (LocalTale, MIT): shows the newest generated chat image in a panel beside the chat and can
// request a new scene image after every AI reply. It does not generate images itself: it calls SillyTavern's own
// Image Generation extension through the slash command "/sd" (so ComfyUI, the workflows and the swap proxy work unchanged).
// Public hooks for other pack parts: window.sceneViewAuto = { on, set(bool) }.
(function () {
  'use strict';
  const KEY = 'sceneview';
  const ctx = () => SillyTavern.getContext();
  const cfg = () => {
    const es = ctx().extensionSettings;
    es[KEY] = Object.assign({ auto: false, trigger: 'scene', collapsed: false }, es[KEY] || {});
    return es[KEY];
  };
  const save = () => ctx().saveSettingsDebounced();
  let busy = false;

  function build() {
    if (document.getElementById('lt_panel')) return;
    const p = document.createElement('div');
    p.id = 'lt_panel';
    p.innerHTML =
      '<div id="lt_img"><span class="lt_empty">No scene image yet.</span></div>' +
      '<div id="lt_bar">' +
      '<button id="lt_gen" title="Generate an image of the current scene">Scene image</button>' +
      '<label title="Generate an image after every AI reply"><input type="checkbox" id="lt_auto"> auto</label>' +
      '<button id="lt_hide" title="Hide or show this panel">&#8596;</button>' +
      '</div>';
    document.body.appendChild(p);
    const c = cfg();
    document.getElementById('lt_auto').checked = !!c.auto;
    p.classList.toggle('lt_collapsed', !!c.collapsed);
    document.getElementById('lt_gen').addEventListener('click', () => generate());
    document.getElementById('lt_auto').addEventListener('change', (e) => setAuto(e.target.checked));
    document.getElementById('lt_hide').addEventListener('click', () => {
      const cc = cfg(); cc.collapsed = !cc.collapsed; save();
      p.classList.toggle('lt_collapsed', cc.collapsed);
    });
  }

  function setAuto(on) {
    const c = cfg(); c.auto = !!on; save();
    const box = document.getElementById('lt_auto'); if (box) box.checked = !!on;
    window.sceneViewAuto.on = !!on;
  }
  window.sceneViewAuto = { on: false, set: (v) => setAuto(v) };

  function showLatest() {
    const imgs = document.querySelectorAll('#chat .mes_img');
    const slot = document.getElementById('lt_img');
    if (!slot || !imgs.length) return;
    const src = imgs[imgs.length - 1].getAttribute('src');
    if (!src) return;
    let el = slot.querySelector('img');
    if (!el) { slot.innerHTML = ''; el = document.createElement('img'); el.alt = 'scene'; slot.appendChild(el); }
    if (el.getAttribute('src') !== src) el.setAttribute('src', src);
  }

  async function generate() {
    if (busy) return;
    busy = true;
    const btn = document.getElementById('lt_gen');
    if (btn) { btn.disabled = true; btn.textContent = 'Rendering...'; }
    try {
      const c = ctx();
      await c.executeSlashCommandsWithOptions('/sd ' + (cfg().trigger || 'scene'), { handleExecutionErrors: true });
    } catch (e) {
      console.warn('[SceneView] image request failed', e);
      if (window.toastr) toastr.warning('Image generation failed. Is ComfyUI running and the Image Generation extension set to ComfyUI?');
    } finally {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Scene image'; }
      showLatest();
    }
  }

  function init() {
    build();
    window.sceneViewAuto.on = !!cfg().auto;
    const c = ctx();
    const es = c.eventSource, ev = c.eventTypes || c.event_types;
    const chat = document.getElementById('chat');
    if (chat) new MutationObserver(showLatest).observe(chat, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    es.on(ev.CHAT_CHANGED, () => setTimeout(showLatest, 300));
    es.on(ev.MESSAGE_RECEIVED, () => {
      if (!cfg().auto || busy) return;
      setTimeout(() => { if (cfg().auto) generate(); }, 600);
    });
    showLatest();
    c.registerSlashCommand && c.registerSlashCommand('sceneview', () => { generate(); return ''; }, [], 'generate a scene image now', true, true);
  }

  const wait = setInterval(() => {
    if (window.SillyTavern && SillyTavern.getContext && document.getElementById('chat')) { clearInterval(wait); init(); }
  }, 500);
})();
