// Design / Simulation modes. Loaded after the existing simulator and toolbar.
// This layer preserves the current analysis engines and the original circuit DOM.
(() => {
  'use strict';
  const run = document.getElementById('runBtn');
  const canvas = document.getElementById('drawingArea');
  if (!run || !canvas) return;
  const root = document.documentElement;
  const lockedToolbar = ['newBtn','openBtn','undoBtn','redoBtn'];
  const toolbarButtons = lockedToolbar.map(id => document.getElementById(id)).filter(Boolean);
  const style = document.createElement('style');
  style.textContent = `
    /* Keep analysis sections and headings in their existing positions. Display
       generated results ONLY when Run is active. */
    html.dla-design-mode .boolean-equation-panel > :not(h3),
    html.dla-design-mode .truth-table-panel .truth-table-content,
    html.dla-design-mode .kmap-panel .kmap-controls,
    html.dla-design-mode .kmap-panel .kmap-content,
    html.dla-design-mode .timing-diagram-panel .timing-diagram-body,
    html.dla-design-mode .algebra-panel .algebra-controls,
    html.dla-design-mode .algebra-panel .algebra-results,
    html.dla-design-mode .algebra-panel .algebra-verified {display:none !important;}
    html.dla-design-mode .boolean-equation-panel::after,
    html.dla-design-mode .truth-table-panel::after,
    html.dla-design-mode .kmap-panel::after,
    html.dla-design-mode .timing-diagram-panel::after {
      content:'Press Run to display analysis results.';
      display:block;text-align:center;color:#8fa9c7;font-size:13px;padding:22px 8px;
    }
    html.dla-simulation-mode #drawingArea {cursor:not-allowed;}
    html.dla-simulation-mode .components-panel,
    html.dla-simulation-mode .advanced-ribbon {cursor:not-allowed;}
    html.dla-simulation-mode #drawingArea .logic-gate,
    html.dla-simulation-mode #drawingArea .wire {cursor:default !important;}
  `;
  document.head.appendChild(style);
  let active = run.getAttribute('aria-pressed') === 'true';
  const apply = () => {
    root.classList.toggle('dla-design-mode', !active);
    root.classList.toggle('dla-simulation-mode', active);
    canvas.setAttribute('aria-readonly', String(active));
    toolbarButtons.forEach(btn => {
      btn.disabled = active;
      if (active) btn.title = 'Stop simulation before editing the circuit';
      else if (btn.title === 'Stop simulation before editing the circuit') btn.removeAttribute('title');
    });
    document.querySelectorAll('.advanced-choices').forEach(menu => { if (active) menu.hidden = true; });
    document.querySelectorAll('.advanced-tab').forEach(tab => { if (active) tab.setAttribute('aria-expanded','false'); });
  };
  apply();
  // The original Run listener toggles aria-pressed; follow its authoritative state.
  document.addEventListener('logic-run-state', event => {
    active = !!event.detail?.active;
    apply();
  });
  // Capture phase runs before legacy edit handlers; block ALL canvas/component
  // pointer edits during simulation, including context menus and branches.
  const editableZones = '.drawing-area, .components-panel, .advanced-ribbon, .circuit-container aside';
  const cancel = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  for (const type of ['pointerdown','pointermove','pointerup','mousedown','mousemove','mouseup','dblclick','click','contextmenu','dragstart','dragover','drop','touchstart','touchmove','touchend']) {
    window.addEventListener(type, event => {
      if (!active || !event.target?.closest?.(editableZones)) return;
      // Print is a read-only operation. Allow its frame-selection capture
      // handlers to receive pointer events even while the circuit is locked.
      // The print controller consumes clicks before any editor handlers run.
      if (document.body.classList.contains('dla-frame-selecting')) return;
      cancel(event);
    }, {capture:true,passive:false});
  }
  // Prevent editing via keyboard while Run is active, including cut/copy/paste,
  // deletion, Undo/Redo, rotations and open-wire commit. Browser refresh stays usable.
  window.addEventListener('keydown', event => {
    if (!active) return;
    // Escape must ALWAYS be able to cancel Print without selecting a frame.
    // The report controller owns the cleanup; don't swallow this key in
    // simulation mode before its document-level listener can receive it.
    if (event.key === 'Escape' && document.body.classList.contains('dla-frame-selecting')) return;
    const key = event.key.toLowerCase();
    const browserKeys = key === 'f5' || ((event.ctrlKey || event.metaKey) && ['r','l','t','w','p','f'].includes(key));
    if (browserKeys) return;
    const target = event.target;
    if (target?.closest?.('.algebra-panel select, .kmap-panel select')) return;
    // Keep tab navigation and ordinary assistive reading available.
    if (['tab','shift','control','alt','meta'].includes(key)) return;
    cancel(event);
  },true);
})();
