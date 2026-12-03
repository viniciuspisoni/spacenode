// Fake C++ side for exercising ui/panel.html in a plain browser (no Archicad).
// Mirrors the event contract of core/Controller.cpp (Renderizar 3.0). Scenario via URL hash:
//   #lowres  small capture warning    #no3d  capture fails    #short  low balance
//   #lost    generation connection loss   #expire  signed link already old
//   #no3     account without the 3.0 block    #noread  reading failed (render still runs)
//   #refund  every option failed and was refunded    #half  one of two options failed (needs an engine with 2)
(function () {
  var hash = location.hash || '';
  var base = location.origin;
  var balance = hash.indexOf('short') >= 0 ? 6 : 90;
  var render3 = {
    engines: [
      { id: 'rigel', name: 'Rigel 3.0', nodes: 10, options: 1 },
      { id: 'antares', name: 'Antares 3.0', nodes: 15, options: 1 },
      { id: 'altair', name: 'Altair 3.0', nodes: 15, options: 1 },
      { id: 'sirius', name: 'Sirius 3.0', nodes: 30, options: 1 }
    ],
    defaults: { engine: 'rigel', light: 'original', fixtures: 'preserve' },
    lights: [{ id: 'original', label: 'Original' }, { id: 'dia', label: 'Dia' }, { id: 'entardecer', label: 'Entardecer' }, { id: 'noite', label: 'Noite' }],
    fixtures: [{ id: 'preserve', label: 'Manter original' }, { id: 'on', label: 'Acesas' }, { id: 'off', label: 'Apagadas' }],
    limits: { sceneTextMax: 500 }
  };
  // What the C++ side sends to the panel: SlimCatalogForUi.
  var catalog = {
    render3: /no3(?!d)/.test(hash) ? null : render3,
    i18n: { render3: { lights: { original: 'Original', dia: 'Day', entardecer: 'Late afternoon', noite: 'Night' }, fixtures: { preserve: 'Keep original', on: 'On', off: 'Off' } } }
  };
  var out = function (type, payload) { setTimeout(function () { window.SpaceNodeUI.receive({ type: type, payload: payload || {} }); }, 0); };
  var connected = false;
  var timers = [];
  var last = null;
  function later(ms, fn) { timers.push(setTimeout(fn, ms)); }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function sessionAndCatalog() {
    out('connection', { status: 'connected', email: 'vinicius@example.com', apiBase: 'https://spacenode.app' });
    out('session', { email: 'vinicius@example.com', balance: { totalBalance: balance }, theme: /light/.test(hash) ? 'light' : 'dark' });
    later(500, function () { out('catalog', { catalog: catalog }); });
  }
  function engineOf(id) { for (var i = 0; i < render3.engines.length; i++) if (render3.engines[i].id === id) return render3.engines[i]; return render3.engines[0]; }
  window.SpaceNode = { post: function (msg) {
    var m = JSON.parse(msg), t = m.type, p = m.payload || {};
    window.__sent = (window.__sent || []).concat([m]);
    if (t === 'ready') { if (connected) sessionAndCatalog(); else out('connection', { status: 'disconnected', apiBase: 'https://spacenode.app' }); }
    else if (t === 'connect') {
      out('connection', { status: 'pairing', pairing: {}, apiBase: 'https://spacenode.app' });
      later(600, function () { out('connection', { status: 'pairing', apiBase: 'https://spacenode.app', pairing: { userCode: 'K7QM-4XD2', verificationUrl: base + '/integrations/pair', expiresAt: Math.floor(Date.now() / 1000) + 600 } }); });
      later(5000, function () { connected = true; sessionAndCatalog(); });
    }
    else if (t === 'cancelConnect') { clearTimers(); out('connection', { status: 'disconnected', apiBase: 'https://spacenode.app' }); }
    else if (t === 'disconnect') { clearTimers(); connected = false; out('connection', { status: 'disconnected', apiBase: 'https://spacenode.app' }); }
    else if (t === 'refresh') { out('session', { balance: { totalBalance: balance } }); out('catalog', { catalog: catalog }); }
    else if (t === 'generate') {
      if (hash.indexOf('no3d') >= 0) { out('error', { scope: 'capture', code: 'no_3d_view', message: '' }); return; }
      var e = engineOf(p.engine);
      out('busy', { busy: true }); out('status', { stage: 'capture' });
      later(500, function () { out('capture', { width: /lowres/.test(hash) ? 640 : 1920, height: /lowres/.test(hash) ? 400 : 1080, viewName: '3D', lowResolution: /lowres/.test(hash) }); out('status', { stage: 'upload' }); });
      later(1200, function () { out('status', { stage: 'read' }); });
      later(2200, function () {
        out('reading', /noread/.test(hash)
          ? { projectType: 'interior', surfaces: [], readingOk: false, reused: false }
          : { projectType: 'interior', readingOk: true, reused: false, surfaces: [
              { nome: 'Piso', material: 'porcelanato cinza claro', surface: 'floor', where: 'bottom' },
              { nome: 'Parede', material: 'reboco pintado branco', surface: 'wall', where: 'left' },
              { nome: 'Bancada', material: 'granito preto', surface: 'counter', where: 'center' }] });
        out('status', { stage: 'generate' });
      });
      later(4500, function () {
        if (/lost/.test(hash)) { out('error', { scope: 'generate', code: 'generate_lost', message: '' }); out('busy', { busy: false }); return; }
        if (/refund/.test(hash)) { out('error', { scope: 'generate', code: 'render3_refunded', message: '', refunded: e.nodes, totalBalance: balance }); out('busy', { busy: false }); return; }
        var half = /half/.test(hash) && e.options > 1;
        var opts = [{ outputUrl: base + '/sample.svg?o=1', renderId: '0b2d6f0e-1c3a-4e5b-8f7a-9c0d1e2f3a4b', variant: 'base' }];
        if (e.options > 1 && !half) opts.push({ outputUrl: base + '/sample.svg?o=2', renderId: '2c4e6a8b-0d1f-4a3b-9c5d-7e8f9a0b1c2d', variant: 'v2' });
        var refunded = half ? Math.floor(e.nodes / 2) : 0;
        balance -= e.nodes - refunded;
        last = { render3: true, options: opts, optionIndex: 0, outputUrl: opts[0].outputUrl, renderId: opts[0].renderId, previewUrl: null,
                 nodesCharged: e.nodes - refunded, refunded: refunded, failedOptions: half ? 1 : 0, totalBalance: balance, recovered: false,
                 engine: e.id, engineName: e.name, light: p.light, fixtures: p.fixtures, projectType: 'interior', resolution: '2k',
                 sourceWidth: 1920, sourceHeight: 1080, signedAt: Math.floor(Date.now() / 1000) - (/expire/.test(hash) ? 3600 : 0) };
        out('result', last);
        out('busy', { busy: false });
      });
    }
    else if (t === 'chooseOption') {
      if (!last || !last.options[p.index]) return;
      last.optionIndex = p.index; last.outputUrl = last.options[p.index].outputUrl; last.renderId = last.options[p.index].renderId;
      out('result', last);
    }
    else if (t === 'cancelGenerate') { clearTimers(); out('busy', { busy: false }); }
    else if (t === 'save') { later(600, function () { out('saved', { path: '/Users/me/Pictures/SpaceNode/spacenode-archicad-20261203-123456-0b2d6f0e.png', name: 'x.png' }); }); }
    else if (t === 'restoreRender') { out('result', { render3: true, renderId: p.id, outputUrl: base + '/sample.svg', previewUrl: null, engineName: last ? last.engineName : 'Rigel 3.0', signedAt: Math.floor(Date.now() / 1000), restored: true }); }
  } };
})();
