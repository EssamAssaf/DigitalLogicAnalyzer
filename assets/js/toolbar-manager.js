// Main toolbar — preserves the existing editor, wire model and analyzers.
// Save/Open uses a standalone JSON circuit file (not browser localStorage).
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  class ToolbarManager {
    constructor() {
      this.fileInput = document.createElement('input');
      this.fileInput.type = 'file';
      this.fileInput.accept = '.dla.json,application/json,.json';
      this.fileInput.hidden = true;
      document.body.appendChild(this.fileInput);
      this.fileInput.addEventListener('change', () => this.openSelectedFile());
      $('newBtn')?.addEventListener('click', () => this.newCircuit());
      $('saveBtn')?.addEventListener('click', () => this.saveCircuit());
      $('openBtn')?.addEventListener('click', () => {this.fileInput.value=''; this.fileInput.click();});
      $('printBtn')?.addEventListener('click', () => window.dlaPrintReport?.());
      $('exportBtn')?.addEventListener('click', () => this.exportPdf());
      $('helpBtn')?.addEventListener('click', () => this.showHelp());
      $('aboutBtn')?.addEventListener('click', () => this.showAbout());
      this.addPrintStyles();
    }

    readCircuit() {
      const gates = [...drawingArea.querySelectorAll('.logic-gate')];
      const ids = new Map(gates.map((gate, i) => [gate, i]));
      const allOpen = window.__dlaGetOpenWires?.() || [];
      const connectionIds = new Map(connections.map((connection, i) => [connection, i]));
      const openIds = new Map(allOpen.map((wire, i) => [wire, i]));
      const points = pts => Array.isArray(pts) ? pts.map(p => ({x:Number(p.x), y:Number(p.y)})) : null;
      return {
        format: 'DigitalLogicAnalyzer', version: 1,
        gates: gates.map(gate => ({html:gate.outerHTML})),
        connections: connections.filter(c => ids.has(c.fromGate) && ids.has(c.toGate)).map(c => ({
          from:ids.get(c.fromGate), to:ids.get(c.toGate),
          inputIndex:Number(c.inputIndex) || 0,outputIndex:Number(c.outputIndex) || 0,
          bends:points(c.bends),routePoints:points(c.routePoints),
          startDirection:c.startDirection || '',endDirection:c.endDirection || '',
          color:c.line?.dataset.wireColor || c.line?.getAttribute('stroke') || '#00ffff',
          openBranch:c.openBranch ? {
            wire:openIds.get(c.openBranch.wire),
            segment:c.openBranch.segment || 0,
            ratio:c.openBranch.ratio || 0
          } : null
        })),
        openWires: allOpen.filter(w => ids.has(w.sourceGate)).map(w => ({
          sourceGate:ids.get(w.sourceGate),sourceKind:w.sourceKind,
          sourceIndex:Number(w.sourceIndex)||0,vertices:points(w.vertices),
          color:w.color || '#00ffff',diagonal:w.line?.dataset.diagonalWire==='true',
          parentWire:openIds.has(w.parentWire) ? openIds.get(w.parentWire) : null,
          parentConnection:connectionIds.has(w.parentConnection) ? connectionIds.get(w.parentConnection) : null,
          parentSegment:Number(w.parentSegment)||0,parentRatio:Number(w.parentRatio)||0
        })),
        inputs:window.__dlaGetInputStates?.() || [],
        outputs:window.__dlaGetOutputNames?.() || []
      };
    }

    clearCircuit() {
      if (typeof cancelCurrentWire === 'function') cancelCurrentWire();
      window.__dlaClearOpenWires?.();
      if (typeof clearCanvasSelection === 'function') clearCanvasSelection();
      drawingArea.querySelectorAll('.logic-gate').forEach(g => g.remove());
      for (const connection of connections) {
        connection.line?.remove();
        connection.openBranch?.dot?.remove();
      }
      connections.length = 0;
      wireLayer.querySelectorAll('.wire-confirmed-junction').forEach(dot => dot.remove());
      if (typeof updateWires === 'function') updateWires();
    }

    newCircuit() {
      const hasContent = drawingArea.querySelector('.logic-gate') || connections.length || window.__dlaGetOpenWires?.().length;
      if (hasContent && !window.confirm('Create a new circuit? Unsaved changes will be lost.')) return;
      this.clearCircuit();
      window.__dlaSetInputStates?.(['A','B','C','D','E','F','G'].map(key => ({key,label:key,value:key==='A'?1:0})));
      window.__dlaSetOutputNames?.(['X','Y','Z','W','V','U']);
      // A new document starts with fresh Undo / Redo history.
      if (typeof undoStack !== 'undefined') undoStack.length = 0;
      if (typeof redoStack !== 'undefined') redoStack.length = 0;
      if (typeof updateHistoryButtons === 'function') updateHistoryButtons();
      document.dispatchEvent(new CustomEvent('dla-circuit-opened'));
    }

    saveCircuit() {
      try {
        const data = JSON.stringify(this.readCircuit(), null, 2);
        const blob = new Blob([data], {type:'application/json'});
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;link.download = 'DigitalLogicCircuit.dla.json';
        document.body.appendChild(link);link.click();link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } catch(error) {
        console.error('Could not save circuit',error);
        window.alert('Could not save the circuit. See the browser console.');
      }
    }

    async openSelectedFile() {
      const file = this.fileInput.files?.[0];
      if (!file) return;
      try {
        if (file.size > 12_000_000) throw new Error('Circuit file is too large.');
        const data = JSON.parse(await file.text());
        if (!data || data.format !== 'DigitalLogicAnalyzer' || data.version !== 1 ||
            !Array.isArray(data.gates) || !Array.isArray(data.connections) || !Array.isArray(data.openWires)) {
          throw new Error('Not a compatible Digital Logic Analyzer circuit file.');
        }
        if (data.gates.length > 500 || data.connections.length > 4000 || data.openWires.length > 4000) {
          throw new Error('Circuit exceeds the supported component limit.');
        }
        const importedGates = data.gates.map(item => {
          const temp = document.createElement('template');
          temp.innerHTML = String(item.html || '').trim();
          const gate = temp.content.firstElementChild;
          if (!gate?.classList.contains('logic-gate') || gate.querySelector('script,iframe,object,embed')) {
            throw new Error('Invalid gate markup in circuit file.');
          }
          for (const el of [gate, ...gate.querySelectorAll('*')]) {
            for (const attr of [...el.attributes]) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
          }
          return gate;
        });
        for (const c of data.connections) {
          if (!Number.isInteger(c.from) || !Number.isInteger(c.to) || !importedGates[c.from] || !importedGates[c.to]) {
            throw new Error('Circuit contains invalid wire references.');
          }
        }
        if ((drawingArea.querySelector('.logic-gate') || connections.length || window.__dlaGetOpenWires?.().length) &&
          !window.confirm('Open this circuit? Unsaved changes will be lost.')) return;
        this.clearCircuit();
        importedGates.forEach(gate => drawingArea.appendChild(gate));
        const restoredConnections = [];
        for (const item of data.connections) {
          const fromGate = importedGates[item.from], toGate = importedGates[item.to];
          const outputPin = fromGate.querySelector(`.output-pin[data-output="${item.outputIndex||0}"]`) || fromGate.querySelector('.output-pin');
          const inputPin = toGate.querySelector(`.input-pin[data-pin="${item.inputIndex}"]`);
          if (!outputPin || !inputPin) continue;
          const line = createWire(getPinPosition(outputPin), getPinPosition(inputPin), item.bends || []);
          if (/^#[\da-fA-F]{6}$/.test(item.color || '')) {
            line.dataset.wireColor = item.color;
            line.setAttribute('stroke',item.color);
            line.style.filter = `drop-shadow(0 0 5px ${item.color})`;
          }
          const connection = {
            fromGate,toGate,inputIndex:Number(item.inputIndex)||0,outputIndex:Number(item.outputIndex)||0,
            bends:item.bends || [],line,
            startDirection:item.startDirection || '',endDirection:item.endDirection || ''
          };
          if (Array.isArray(item.routePoints)) connection.routePoints=item.routePoints.map(p=>({x:p.x,y:p.y}));
          connections.push(connection);
          restoredConnections.push(connection);
        }
        window.__dlaRestoreOpenWires?.(data.openWires, importedGates, restoredConnections);
        const opened = window.__dlaGetOpenWires?.() || [];
        data.connections.forEach((item,i) => {
          const connection=restoredConnections[i];
          const saved=item.openBranch;
          if (!connection || !saved || !Number.isInteger(saved.wire) || !opened[saved.wire]) return;
          const dot=document.createElementNS('http://www.w3.org/2000/svg','circle');
          dot.classList.add('wire-confirmed-junction');
          dot.setAttribute('r','4.5');dot.setAttribute('fill',opened[saved.wire].color);
          dot.style.pointerEvents='none';
          wireLayer.appendChild(dot);
          connection.openBranch={wire:opened[saved.wire],segment:saved.segment||0,ratio:saved.ratio||0,dot};
        });
        window.__dlaSetInputStates?.(data.inputs);
        window.__dlaSetOutputNames?.(data.outputs);
        updateWires();
        if (typeof undoStack !== 'undefined') undoStack.length=0;
        if (typeof redoStack !== 'undefined') redoStack.length=0;
        if (typeof updateHistoryButtons === 'function') updateHistoryButtons();
        document.dispatchEvent(new CustomEvent('dla-circuit-opened'));
      } catch(error) {
        console.error('Could not open circuit', error);
        window.alert(error?.message || 'Could not open the circuit file.');
      } finally {this.fileInput.value='';}
    }

    exportPdf() {
      if (typeof window.dlaExportColoredPdf !== 'function') {
        window.alert('PDF export is unavailable.');
        return;
      }
      return window.dlaExportColoredPdf();
    }

    // The guide is intentionally separate from the project/author information.
    // All controls documented here were checked against the current event handlers.
    showHelp() {
      if (!this.guideDialog) {
        const dialog = document.createElement('dialog');
        dialog.className = 'dla-help-dialog dla-guide-dialog';
        dialog.setAttribute('aria-label', 'User guide');
        dialog.innerHTML = `
          <div class="dla-help-header">
            <strong>User Guide</strong>
            <form method="dialog"><button type="submit" aria-label="Close user guide">Close</button></form>
          </div>
          <div class="dla-help-paper dla-guide-paper">
            <div class="dla-guide-intro">Digital Logic Circuit Designer &amp; Analyzer — Controls and Instructions</div>
            <section><h3>Getting Started</h3>
              <p>Use the Components panel to add inputs, gates, and outputs to the Circuit Design Area. Click a component button to place it on the canvas. Drag components to arrange the circuit, and connect their pins with wires.</p>
              <p>Use the input switches to toggle values between 0 and 1. The edit control beside an input lets you rename its label.</p>
            </section>
            <section><h3>Mouse Controls</h3>
              <table><thead><tr><th>Action</th><th>Function</th></tr></thead><tbody>
                <tr><td>Left-click</td><td>Select a gate or wire, operate a control, or place a wire bend while drawing.</td></tr>
                <tr><td>Left-click and drag</td><td>Move a gate, or draw a selection rectangle on empty canvas to select multiple items.</td></tr>
                <tr><td>Double-click a wire</td><td>Start a new branch from that wire at the clicked location.</td></tr>
                <tr><td>Right-click a gate</td><td>Open its context menu (available actions depend on component type), including rotation, deletion, and relevant input/enable/convert options.</td></tr>
                <tr><td>Right-click a wire</td><td>Open wire-specific options, including diagonal routing when available.</td></tr>
                <tr><td>Click empty canvas</td><td>Clear selection when not drawing a wire; when drawing, place an intermediate wire bend.</td></tr>
              </tbody></table>
            </section>
            <section><h3>Keyboard Shortcuts</h3>
              <table><thead><tr><th>Key</th><th>Function</th></tr></thead><tbody>
                <tr><td><kbd>Enter</kbd></td><td>Finish an open wire/branch, or confirm a wire-segment move, when the corresponding operation is active.</td></tr>
                <tr><td><kbd>Esc</kbd></td><td>Cancel an active drawing, branch, selection, or wire-editing operation. It also closes an open dialog.</td></tr>
                <tr><td><kbd>Delete</kbd></td><td>Remove selected gates or wires (outside text-entry fields).</td></tr>
                <tr><td><kbd>Backspace</kbd></td><td>Remove the last bend while routing a wire or branch, when supported by the active routing mode.</td></tr>
                <tr><td><kbd>Ctrl + Z</kbd></td><td>Undo the last recorded circuit edit.</td></tr>
                <tr><td><kbd>Ctrl + Y</kbd></td><td>Redo the last undone circuit edit.</td></tr>
                <tr><td><kbd>Ctrl + Shift + Z</kbd></td><td>Alternative Redo shortcut.</td></tr>
                <tr><td><kbd>Ctrl + C</kbd></td><td>Copy selected components.</td></tr>
                <tr><td><kbd>Ctrl + V</kbd></td><td>Paste copied components.</td></tr>
                <tr><td><kbd>Ctrl + D</kbd></td><td>Duplicate selected components.</td></tr>
              </tbody></table>
            </section>
            <section><h3>Wires and Junctions</h3>
              <p>Start a wire from a component pin and connect it to a compatible pin. Click the canvas to create intermediate bends. Double-click an existing wire to start a branch. Press Enter to leave an open branch endpoint, or Esc to cancel the current operation.</p>
              <p>Junction nodes represent electrical connections. A wire bridge at a crossing represents wires passing over each other without an electrical connection. Diagonal routing is accessed through the wire context menu.</p>
            </section>
            <section><h3>Digital Components</h3>
              <p>The bottom component toolbar contains Adders, Comparator, Encoder / Decoder, MUX / DEMUX, Latches, and Flip-Flops / CLK. Click a category, select the desired component, and place it on the canvas. Right-click a placed component for its available configuration options.</p>
            </section>
            <section><h3>Design Mode &amp; Simulation Mode</h3>
              <p><strong>Workflow:</strong> Design Mode &rarr; <strong>Run</strong> &rarr; Simulation Mode (Locked) &rarr; <strong>Stop</strong> &rarr; Design Mode (Unlocked).</p>
              <p><strong>Design Mode (before Run):</strong> Build and edit your circuit. You may add, move, rotate, delete, copy, and paste components; create or modify wires and branches; rename or configure inputs; and use Undo and Redo. Simulation results are hidden until you press Run.</p>
              <p><strong>Simulation Mode (after Run):</strong> The circuit design is locked to prevent accidental changes. You cannot add, move, rotate, delete, copy, or paste components, change connections, edit wires, or use circuit-editing shortcuts such as Undo and Redo. You can inspect the circuit and its generated analysis results, including Boolean Equations, Truth Table, Karnaugh Maps (SOP/POS), Boolean Algebra &amp; Simplification, and Timing Diagram.</p>
              <p><strong>Stop:</strong> Stop the simulation to hide the generated analysis results, clear the active output indication, and unlock the circuit for editing again. Your existing circuit layout and connections remain unchanged.</p>
              <p><strong>Important:</strong> To make any change to the circuit, first press <strong>Stop</strong>, make your edits in Design Mode, and then press <strong>Run</strong> again to view updated results.</p>
            </section>
            <section><h3>Simulation and Analysis</h3>
              <p>Connect the circuit, set its input values, then click <strong>Run</strong> to evaluate outputs. Use <strong>Stop</strong> to end simulation and unlock editing. The analysis areas show Boolean Equations, Truth Table, Karnaugh Map, Boolean Algebra &amp; Simplification, and Timing Diagram when applicable.</p>
            </section>
            <section><h3>Main Toolbar</h3>
              <table><thead><tr><th>Button</th><th>Function</th></tr></thead><tbody>
                <tr><td>New</td><td>Start a new circuit; prompts before discarding an existing design.</td></tr>
                <tr><td>Open</td><td>Load a previously saved compatible JSON circuit file.</td></tr>
                <tr><td>Undo / Redo</td><td>Step backward or forward through recorded circuit edits.</td></tr>
                <tr><td>Save</td><td>Download the current circuit as a JSON file.</td></tr>
                <tr><td>Print</td><td>Available in both Design Mode and Simulation Mode. Enter print-selection mode, hover over a frame, click it to preview and print. Press Esc at any time before selecting a frame to cancel without printing. Printing does not change the Run / Stop state or unlock circuit editing.</td></tr>
                <tr><td>Export PDF</td><td>Download the report as a color PDF.</td></tr>
                <tr><td>Run / Stop</td><td>Run analysis and lock circuit editing; Stop to hide results and unlock editing.</td></tr>
                <tr><td>Help</td><td>Open this user guide.</td></tr>
                <tr><td>About</td><td>Show project, university, author, and supervisor information.</td></tr>
              </tbody></table>
            </section>
          </div>`;
        document.body.appendChild(dialog);
        this.guideDialog = dialog;
      }
      if (!this.guideDialog.open) this.guideDialog.showModal();
    }

    showAbout() {
      if (!this.aboutDialog) {
        const dialog = document.createElement('dialog');
        dialog.className = 'dla-help-dialog';
        dialog.setAttribute('aria-label', 'Project information');
        dialog.innerHTML = `<div class="dla-help-header">
            <strong>Project Information</strong>
            <form method="dialog"><button type="submit" aria-label="Close project information">Close</button></form>
          </div><div class="dla-help-paper"></div>`;
        document.body.appendChild(dialog);
        this.aboutDialog = dialog;
      }
      // Keep the existing credit details in sync with their footer source.
      const source = document.getElementById('project-credits');
      const paper = this.aboutDialog.querySelector('.dla-help-paper');
      paper.replaceChildren();
      if (source) {
        const copy = source.cloneNode(true);
        copy.id = 'dla-help-credits';
        copy.classList.add('dla-help-credits');
        paper.appendChild(copy);
      } else {
        const message = document.createElement('p');
        message.textContent = 'Project information is unavailable.';
        paper.appendChild(message);
      }
      if (!this.aboutDialog.open) this.aboutDialog.showModal();
    }

    addPrintStyles() {
      const style=document.createElement('style');
      style.textContent=`
        .dla-help-dialog { box-sizing:border-box; width:min(94vw,880px); max-width:880px;
          max-height:90vh; border:1px solid #00bfff; border-radius:12px;
          background:#07152e; color:#f0f8ff; padding:12px; box-shadow:0 0 25px #00bfff50;
          font:15px/1.5 Arial,sans-serif; }
        .dla-help-dialog::backdrop { background:#000b; }
        .dla-help-header { display:flex; align-items:center; justify-content:space-between;
          gap:15px; margin-bottom:12px; padding:0 4px; }
        .dla-help-header button { background:#124171; color:white; border:1px solid #00bfff;
          border-radius:7px; padding:8px 20px; cursor:pointer; }
        .dla-help-paper { background:#fff; color:#111; border-radius:10px; padding:22px 14px;
          overflow-y:auto; max-height:calc(90vh - 95px); }
        .dla-help-dialog #dla-help-credits { box-sizing:border-box; width:100%; margin:0;
          padding:28px 20px 35px; color:#111; background:#fff;
          border:1.5px solid #333; border-radius:12px; box-shadow:none; }
        .dla-help-dialog #dla-help-credits .credits-university-logo { filter:brightness(0) !important; }
        .dla-help-dialog #dla-help-credits .credits-heading::before,
        .dla-help-dialog #dla-help-credits .credits-heading::after { background:#444; }
        .dla-help-dialog #dla-help-credits .credits-heading span,
        .dla-help-dialog #dla-help-credits .credits-supervisor { background:white; color:#111;
          border:1px solid #444; }
        .dla-help-dialog #dla-help-credits .credits-degree { background:white; color:#111;
          border-color:#444; }
        .dla-help-dialog #dla-help-credits a { color:#111; }
        .dla-help-dialog #dla-help-credits .credits-copyright { color:#444; }
        .dla-guide-paper { text-align:left; line-height:1.55; padding:22px 27px; }
        .dla-guide-intro { font-weight:700; text-align:center; padding:9px 0 15px; color:#173451; }
        .dla-guide-paper section { margin:0 0 19px; }
        .dla-guide-paper h3 { font-size:18px; border-bottom:1px solid #bbc9d4;
          margin:0 0 9px; padding-bottom:5px; color:#122c46; }
        .dla-guide-paper p { margin:7px 0; color:#172637; }
        .dla-guide-paper table { width:100%; border-collapse:collapse; font-size:14px; table-layout:fixed; }
        .dla-guide-paper th,.dla-guide-paper td { padding:9px 10px; border:1px solid #bcc7d0;
          vertical-align:top; overflow-wrap:anywhere; color:#152335; }
        .dla-guide-paper th { background:#eaf0f5; color:#122c46; text-align:left; }
        .dla-guide-paper th:first-child,.dla-guide-paper td:first-child { width:32%; }
        .dla-guide-paper kbd { font:600 13px Arial,sans-serif; padding:2px 5px;
          border:1px solid #bac6d2; border-radius:4px; background:#f2f5f8; white-space:nowrap; }
        @media (max-width:600px) { .dla-guide-paper { padding:14px 9px; }
          .dla-guide-paper table {font-size:12px;} .dla-guide-paper th,.dla-guide-paper td {padding:7px 5px;} }
        @media (max-width:600px) { .dla-help-paper { padding:10px 5px; }
          .dla-help-dialog #dla-help-credits { padding:18px 9px 36px; } }
      `;
      document.head.appendChild(style);
    }
  }
  window.dlaToolbarManager = new ToolbarManager();
})();
