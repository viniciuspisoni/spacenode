#!/usr/bin/env node
// Exercises the palette's event/command contract without Archicad or a browser.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const html = fs.readFileSync(path.join(root, 'ui/panel.html'), 'utf8')
const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
assert.ok(script.includes('SpaceNodeUI'), 'palette script found')

function createUi(language = 'pt-BR') {
  const sent = []
  const handlers = {}
  const elements = Object.fromEntries(['main', 'who', 'menu-disconnect', 'foot-api'].map((id) => [id, {
    id, innerHTML: '', textContent: '', hidden: false, title: '', setAttribute() {}
  }]))
  const document = {
    activeElement: null,
    documentElement: { lang: '', classList: { toggle() {} } },
    getElementById: (id) => elements[id] || null,
    addEventListener: (type, fn) => { handlers[type] = fn }
  }
  const window = {
    SpaceNode: { post: (raw) => sent.push(JSON.parse(raw)) },
    scrollY: 0,
    scrollTo() {},
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    console: { error: (e) => { throw e } }
  }
  vm.runInNewContext(script, { document, window, navigator: { language }, setTimeout, setInterval: () => 1, clearTimeout, console }, { filename: 'panel.html' })
  const receive = (type, payload) => window.SpaceNodeUI.receive({ type, payload })
  const click = (act, value = '') => handlers.click({ target: { closest: () => ({
    disabled: false, getAttribute: (name) => name === 'data-act' ? act : value
  }) } })
  const input = (id, value) => handlers.input({ target: { id, value } })
  return { sent, elements, window, receive, click, input, markup: () => elements.main.innerHTML }
}

const ui = createUi()
assert.equal(ui.sent[0].type, 'ready')
ui.receive('connection', { status: 'disconnected', apiBase: 'https://spacenode.app' })
assert.match(ui.markup(), /Conectar conta/)
assert.match(ui.markup(), /Testar captura 3D/)
ui.click('testCapture')
assert.equal(ui.sent.at(-1).type, 'testCapture')
ui.receive('error', { scope: 'capture', code: 'capture_demo' })
assert.match(ui.markup(), /modo Demo do Archicad não permite salvar/)
ui.receive('error', { scope: 'connect', code: 'not_found', httpStatus: 404 })
assert.match(ui.markup(), /HTTP 404/)
ui.click('connect')
assert.equal(ui.sent.at(-1).type, 'connect')
ui.receive('connection', { status: 'pairing', pairing: { userCode: '<b>K7QM</b>', expiresAt: Math.floor(Date.now() / 1000) + 600 } })
assert.ok(ui.markup().includes('&lt;b&gt;K7QM&lt;/b&gt;'))
assert.ok(!ui.markup().includes('<b>K7QM</b>'))
ui.click('cancelConnect')
assert.equal(ui.sent.at(-1).type, 'cancelConnect')


// What the C++ side sends to the panel (SlimCatalogForUi): the render3 block and its EN labels only.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/catalog.json'), 'utf8'))
const slim = (cat) => {
  const r3 = cat.render3 ? { engines: cat.render3.engines, defaults: cat.render3.defaults, lights: cat.render3.lights, fixtures: cat.render3.fixtures, limits: { sceneTextMax: cat.render3.limits.sceneTextMax } } : null
  return { render3: r3, i18n: { render3: (cat.i18n && cat.i18n.en && cat.i18n.en.render3) || {} } }
}

ui.receive('connection', { status: 'connected', email: 'user@example.test', apiBase: 'https://spacenode.app' })
ui.receive('session', { balance: { totalBalance: 100 }, theme: 'light' })

// Account without the 3.0 yet: no form, no generate button, a Refresh to pick it up later.
ui.receive('catalog', { catalog: slim({ ...fixture, render3: undefined }) })
assert.match(ui.markup(), /ainda não está liberado nesta conta/)
assert.ok(!ui.markup().includes('data-act="generate"'))
assert.match(ui.markup(), /Testar captura 3D/)

const catalog = slim(fixture)
catalog.render3.engines[0].name = '<img src=x onerror=alert(1)>'
ui.receive('catalog', { catalog })
assert.match(ui.markup(), /Gerar render · 10 Nodes/)          // Rigel is the default; price is per click
assert.ok(ui.markup().includes('&lt;img src=x onerror=alert(1)&gt;'))
assert.ok(!ui.markup().includes('<img src=x onerror=alert(1)>'))
assert.ok(!/resolu/i.test(ui.markup()), '3.0 has no resolution picker')
assert.match(ui.markup(), /Entardecer/)
assert.match(ui.markup(), /Manter original/)
assert.match(ui.markup(), /maxlength="500"/)
assert.match(ui.markup(), /Renderiza em 2K/)

ui.click('light', 'noite')
ui.click('fixtures', 'on')
ui.click('engine', 'sirius')
assert.match(ui.markup(), /Gerar render · 30 Nodes/)
ui.input('f-scene', 'um cachorro no jardim')
ui.click('generate')
const gen = ui.sent.at(-1)
assert.equal(gen.type, 'generate')
assert.deepEqual(gen.payload, { engine: 'sirius', light: 'noite', fixtures: 'on', sceneText: 'um cachorro no jardim' })

ui.input('f-scene', 'x'.repeat(900))
ui.click('generate')
assert.equal(ui.sent.at(-1).payload.sceneText.length, 500, 'scene text is capped by limits.sceneTextMax')

ui.receive('busy', { busy: true })
ui.receive('status', { stage: 'read' })
assert.match(ui.markup(), /Lendo a vista — não cobra Nodes/)
assert.match(ui.markup(), /data-act="engine" data-v="rigel" aria-pressed="false" disabled/)
ui.receive('reading', { projectType: 'exterior', readingOk: true, surfaces: [{ nome: '<b>Piso</b>', material: 'porcelanato' }, { nome: 'Parede', material: '' }] })
assert.match(ui.markup(), /Leitura da vista/)
assert.match(ui.markup(), /Exterior/)
assert.ok(ui.markup().includes('&lt;b&gt;Piso&lt;/b&gt;'))
assert.match(ui.markup(), /porcelanato/)
ui.receive('status', { stage: 'generate' })
assert.match(ui.markup(), /Gerando o render/)
ui.receive('reading', { projectType: 'interior', readingOk: false, surfaces: [] })
assert.match(ui.markup(), /Não deu pra ler as superfícies/)
ui.receive('busy', { busy: false })

ui.receive('session', { balance: { totalBalance: 1 } })
assert.match(ui.markup(), /Saldo insuficiente/)
assert.match(ui.markup(), /data-act="generate" disabled/)

ui.receive('capture', { width: 1920, height: 1080, diagnostic: true })
assert.match(ui.markup(), /Captura 3D concluída/)
ui.receive('result', { renderId: 'render-1', outputUrl: 'javascript:alert(1)', nodesCharged: 10 })
assert.ok(!ui.markup().includes('src="javascript:'))

// Rigel (one image since 03/12): no strip.
const now = Math.floor(Date.now() / 1000)
ui.receive('result', { render3: true, optionIndex: 0, outputUrl: 'https://spacenode.app/a.png', renderId: 'render-a', nodesCharged: 10, engineName: 'Rigel 3.0', light: 'noite', fixtures: 'on', signedAt: now,
  options: [{ outputUrl: 'https://spacenode.app/a.png', renderId: 'render-a' }] })
assert.match(ui.markup(), /src="https:\/\/spacenode.app\/a.png"/)
assert.ok(!ui.markup().includes('data-act="chooseOption"'), 'one image = no strip')
assert.match(ui.markup(), /Rigel 3.0/)

// Two options side by side (generic: no engine returns two today); picking one goes to C++ (it owns the current image).
const two = { render3: true, optionIndex: 0, outputUrl: 'https://spacenode.app/a.png', renderId: 'render-a', nodesCharged: 20, engineName: 'Rigel 3.0', light: 'noite', fixtures: 'on', signedAt: now,
  options: [{ outputUrl: 'https://spacenode.app/a.png', renderId: 'render-a' }, { outputUrl: 'https://spacenode.app/b.png', renderId: 'render-b' }] }
ui.receive('result', two)
assert.match(ui.markup(), /src="https:\/\/spacenode.app\/a.png"/)
assert.match(ui.markup(), /Opção 1/)
assert.match(ui.markup(), /Opção 2/)
assert.match(ui.markup(), /data-act="chooseOption" data-v="0" aria-checked="true"/)
assert.match(ui.markup(), /Rigel 3.0/)
assert.match(ui.markup(), /Noite · Luminárias: acesas/)
const before = ui.sent.length
ui.click('chooseOption', '0')
assert.equal(ui.sent.length, before, 'choosing the current option sends nothing')
ui.click('chooseOption', '1')
assert.deepEqual(ui.sent.at(-1), { type: 'chooseOption', payload: { index: 1 } })
ui.receive('result', { ...two, optionIndex: 1, outputUrl: 'https://spacenode.app/b.png', renderId: 'render-b' })
assert.match(ui.markup(), /id="result-img" data-act="openResult" alt="Render" src="https:\/\/spacenode.app\/b.png"/)
assert.match(ui.markup(), /data-act="chooseOption" data-v="1" aria-checked="true"/)
ui.receive('result', { ...two, options: [two.options[0], { outputUrl: 'javascript:x', renderId: null }] })
assert.match(ui.markup(), /data-act="chooseOption" data-v="1" aria-checked="false" disabled/)
assert.ok(!ui.markup().includes('src="javascript:'))
ui.receive('result', { ...two, options: [two.options[0]], failedOptions: 1, refunded: 10, nodesCharged: 10 })
assert.match(ui.markup(), /Uma das opções falhou; devolvemos 10 Nodes/)
assert.ok(!ui.markup().includes('data-act="chooseOption"'), 'one option = no strip')

ui.click('save')
assert.equal(ui.sent.at(-1).type, 'save')
ui.receive('saved', { path: '/tmp/render.png' })
assert.match(ui.markup(), /Mostrar na pasta/)
ui.receive('result', { renderId: 'render-2', outputUrl: 'https://spacenode.app/render.png', signedAt: now - 3600 })
assert.match(ui.markup(), /Atualizar link/)
ui.click('restore')
assert.equal(ui.sent.at(-1).type, 'restoreRender')
assert.equal(ui.sent.at(-1).payload.id, 'render-2')

ui.receive('error', { scope: 'generate', code: 'render3_refunded', refunded: 10, totalBalance: 120 })
assert.match(ui.markup(), /Devolvemos os 10 Nodes/)
assert.match(ui.markup(), /120 Nodes/)
ui.receive('error', { scope: 'generate', code: 'render3_unavailable' })
assert.match(ui.markup(), /ainda não está liberado/)
ui.receive('error', { scope: 'generate', code: 'read_failed' })
assert.match(ui.markup(), /Nada foi cobrado/)

const en = createUi('en-US')
en.receive('connection', { status: 'disconnected' })
assert.match(en.markup(), /Connect account/)
en.receive('error', { scope: 'capture', code: 'capture_demo' })
assert.match(en.markup(), /Archicad Demo cannot save/)
en.receive('connection', { status: 'connected', email: 'user@example.test' })
en.receive('catalog', { catalog: slim(fixture) })
assert.match(en.markup(), /Late afternoon/)
assert.match(en.markup(), /Keep original/)
assert.match(en.markup(), /Generate render · 10 Nodes/)
en.receive('error', { scope: 'generate', code: 'render3_refunded', refunded: 15 })
assert.match(en.markup(), /We returned the 15 Nodes/)

console.log('Palette contract OK — pairing, Demo, HTTP errors, 3.0 catalog, light/fixtures/engine, scene text cap, reading, options, refunds, save, signed link, escaping, PT/EN')
