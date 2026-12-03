/**
 * Verificação offline do painel do plugin SketchUp — Renderizar 3.0 (2.0.0):
 * modo 3.0 como padrão quando o catálogo traz o bloco render3, "Motores
 * clássicos" atrás de um link, Ler a vista (superfícies + texturas do modelo
 * como amostra), luz e luminárias, as duas opções do Rigel lado a lado, lote,
 * "Travar ajustes" sem semente, Histórico/diário com o nome do motor e inglês.
 *
 * Roda o dialog.html real num Chromium headless com a ponte Ruby substituída
 * (window.sketchup vira um Proxy que grava as chamadas). Nenhuma requisição
 * HTTP sai: tudo fora das fixtures locais é bloqueado.
 *
 *   node scripts/verify-sketchup-render3.mjs
 *   SKETCHUP_TEST_CHANNEL=chrome node scripts/verify-sketchup-render3.mjs
 *   node scripts/verify-sketchup-render3.mjs --screenshots=.tmp/render3
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const panelUrl = pathToFileURL(path.join(root, 'sketchup/spacenode/dialog.html')).href;
const screenshotArg = process.argv.find((arg) => arg.startsWith('--screenshots='));
const screenshotDir = screenshotArg ? path.resolve(screenshotArg.slice('--screenshots='.length)) : null;

const optionUrls = ['https://sketchup-fixture.invalid/opcao-1.svg', 'https://sketchup-fixture.invalid/opcao-2.svg'];
const fixtureSvg = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="${fill}"/><rect x="200" y="300" width="600" height="400" fill="#7a5a3a"/></svg>`;
const captureUrl = `data:image/svg+xml,${encodeURIComponent(fixtureSvg('#c9d3d8'))}`;
const CAMERA = { eye: [100, 200, 60], target: [0, 0, 40], up: [0, 0, 1], perspective: true, fov: 35 };
const PHOTO = { aspect: 1.7778, frameAspect: 1.7778, level: false };

// Mesmo formato de lib/render3/plugin-catalog.ts (catálogo v11).
const RENDER3 = {
  engines: [
    { id: 'rigel', name: 'Rigel 3.0', nodes: 10, options: 1 },
    { id: 'antares', name: 'Antares 3.0', nodes: 15, options: 1 },
    { id: 'altair', name: 'Altair 3.0', nodes: 15, options: 1 },
    { id: 'sirius', name: 'Sirius 3.0', nodes: 30, options: 1 },
  ],
  defaults: { engine: 'rigel', light: 'original', fixtures: 'preserve' },
  lights: [
    { id: 'original', label: 'Original' }, { id: 'dia', label: 'Dia' },
    { id: 'entardecer', label: 'Entardecer' }, { id: 'noite', label: 'Noite' },
  ],
  fixtures: [{ id: 'preserve', label: 'Manter original' }, { id: 'on', label: 'Acesas' }, { id: 'off', label: 'Apagadas' }],
  resolution: '2k',
  historyNames: { mai27flash: 'Rigel 3.0', seedream55: 'Antares 3.0', nb21: 'Altair 3.0', mai27: 'Sirius 3.0' },
  limits: { maxSamples: 4, sceneTextMax: 500, sourceMaxBytes: 20000000, sampleMaxBytes: 8000000 },
};
const I18N_EN = {
  ui: {
    render3: {
      lights: { original: 'Original', dia: 'Day', entardecer: 'Late afternoon', noite: 'Night' },
      fixtures: { preserve: 'Keep original', on: 'On', off: 'Off' },
    },
  },
};
function catalog({ with3 = true, en = false } = {}) {
  return {
    version: with3 ? 11 : 10,
    defaults: { engine: 'quasar', resolution: '2k' },
    projectTypes: [{
      id: 'interior', label: 'Interior', backgroundLabel: 'Fundo',
      backgrounds: ['Preservar Original'], materialFields: [],
      segments: [{ name: 'Preservar Original', environments: ['Preservar Original'], lighting: ['Preservar Original'], sceneElements: [] }],
    }],
    engines: [
      { id: 'quasar', name: 'Quasar', tagline: '', description: '', resolutions: [{ id: '2k', label: '2K', nodes: 20 }] },
      { id: 'vega', name: 'Vega', tagline: '', description: '', resolutions: [{ id: '2k', label: '2K', nodes: 30 }, { id: '4k', label: '4K', nodes: 60 }] },
    ],
    ...(en ? { i18n: { en: I18N_EN } } : {}),
    ...(with3 ? { render3: structuredClone(RENDER3) } : {}),
  };
}

// Leitura de uma cozinha: piso, parede do fundo e teto; três texturas do
// modelo na vista, cada uma dominando uma orientação.
const READING = {
  projectType: 'interior',
  surfaces: [
    { nome: 'Piso', material: 'porcelanato cinza', surface: 'the floor', where: 'bottom of image 1' },
    { nome: 'Parede do fundo', material: 'reboco branco', surface: 'the back wall', where: 'centre of image 1' },
    { nome: 'Teto', material: 'gesso', surface: 'the ceiling', where: 'top of image 1' },
    { nome: 'Bancada', material: 'granito', surface: 'the countertop', where: 'right of image 1' },
  ],
  readingOk: true,
  materials: [
    { name: 'Madeira_Carvalho', displayName: 'Madeira Carvalho', share: 0.3, up: 90, down: 0, side: 6, cx: 0.5, cy: 0.8 },
    { name: 'Reboco', displayName: 'Reboco', share: 0.25, up: 0, down: 0, side: 80, cx: 0.5, cy: 0.45 },
    { name: 'Forro', displayName: 'Forro', share: 0.12, up: 0, down: 40, side: 0, cx: 0.5, cy: 0.1 },
    { name: 'Marmore', displayName: 'Mármore', share: 0.05, up: 8, down: 0, side: 4, cx: 0.8, cy: 0.6 },
    { name: 'Tijolo_tif', displayName: 'Tijolo (tif)', share: 0.02, up: 0, down: 0, side: 6, cx: 0.1, cy: 0.5, unsupported: true },
  ],
  sceneName: 'Cozinha',
  camera: CAMERA,
};
const MODEL_MATERIALS = [
  { name: 'Madeira_Carvalho', displayName: 'Madeira Carvalho' },
  { name: 'Reboco', displayName: 'Reboco' },
  { name: 'Forro', displayName: 'Forro' },
  { name: 'Marmore', displayName: 'Mármore' },
  { name: 'Porcelanato_Preto', displayName: 'Porcelanato Preto' },
  { name: 'Tijolo_tif', displayName: 'Tijolo (tif)', unsupported: true },
];

function result3(overrides = {}) {
  return {
    id: 'r3-a', kind: 'render', render3: true,
    renderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    outputUrl: optionUrls[0], previewUrl: null, originalUrl: 'https://sketchup-fixture.invalid/source.png',
    options: [
      { outputUrl: optionUrls[0], renderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', variant: 'v2' },
    ],
    optionIndex: 0, failedOptions: 0, refunded: 0, nodesCharged: 10, totalBalance: 990,
    engine: 'rigel', engineName: 'Rigel 3.0', light: 'original', fixtures: 'preserve', resolution: '2k',
    camera: CAMERA, photo: PHOTO, sceneName: 'Cozinha',
    conditioning: { render3: true, readingOk: true, materialsRequested: 0, materialsSent: 0, skipped: [] },
    createdAt: '2026-12-03T14:00:00Z', signedAt: Math.floor(Date.now() / 1000),
    modelFingerprint: { entities: 12, definitions: 3, diag: 500 },
    ...overrides,
  };
}

// Nenhum motor gera 2 opções desde 03/12 (o Rigel passou a 1 imagem), mas o
// painel segue genérico: quantas opções a rota devolver, tantas na tira.
function result3Two(overrides = {}) {
  return result3({
    options: [
      { outputUrl: optionUrls[0], renderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', variant: 'base' },
      { outputUrl: optionUrls[1], renderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', variant: 'v2' },
    ],
    nodesCharged: 20, totalBalance: 980,
    ...overrides,
  });
}

async function receive(page, event, payload) {
  await page.evaluate(({ event, payload }) => window.SpaceNodeBridge.receive(event, payload), { event, payload });
}
async function calls(page) { return page.evaluate(() => window.__calls.splice(0)); }
async function text(page, sel) { return ((await page.locator(sel).textContent()) || '').trim(); }
async function visible(page, sel) { return page.locator(sel).isVisible(); }
async function sheetOpen(page, id) { return page.evaluate((id) => document.getElementById(id).classList.contains('is-open'), id); }

async function setup(context, { with3 = true, locale = 'pt', projectStyle } = {}) {
  await context.addInitScript(({ captureUrl, materials }) => {
    window.__calls = [];
    window.sketchup = new Proxy({}, {
      get(_t, name) {
        return (raw) => {
          let payload = raw;
          if (typeof raw === 'string') { try { payload = JSON.parse(raw); } catch { /* string */ } }
          window.__calls.push({ name: String(name), payload });
          if (name === 'captureViewport') window.SpaceNodeBridge.receive('capture', { imageDataUrl: captureUrl, width: 1600, height: 900 });
          if (name === 'listScenes') window.SpaceNodeBridge.receive('scenes', { scenes: [{ index: 0, name: 'Cozinha' }, { index: 1, name: 'Sala' }] });
          if (name === 'listMaterials') window.SpaceNodeBridge.receive('materials', { materials });
        };
      },
    });
  }, { captureUrl, materials: MODEL_MATERIALS });
  await context.route(/^https?:\/\//, async (route) => {
    const url = route.request().url();
    if (url === optionUrls[0]) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: fixtureSvg('#d8d0c0') });
    if (url === optionUrls[1]) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: fixtureSvg('#b9c4a8') });
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(panelUrl);
  await page.waitForFunction(() => !!window.SpaceNodeBridge);
  await receive(page, 'state', {
    authenticated: true, sessionFresh: true, devicePaired: true, locale, themeSetting: 'light',
    userEmail: 'fixture@example.invalid', balance: { totalBalance: 1000 }, version: 'render3-fixture', journal: [],
    ...(projectStyle !== undefined ? { projectStyle } : {}),
  });
  await receive(page, 'catalog', catalog({ with3, en: locale === 'en' }));
  await calls(page);
  return { page, errors };
}

async function readView(page, reading = READING) {
  await page.locator('#rowMaterials3').click();
  await page.locator('#read3Button').click();
  const sent = await calls(page);
  const read = sent.find((c) => c.name === 'render3Read');
  assert.ok(read, 'Ler a vista chama o Ruby');
  assert.equal(read.payload.photo.aspect !== undefined, true, 'a leitura leva os ajustes de Fotografia');
  assert.ok(await visible(page, '#previewOverlay'), 'a leitura mostra o andamento');
  // A captura (que fecha as folhas) chega antes da leitura.
  await receive(page, 'capture', { imageDataUrl: captureUrl, width: 1600, height: 900 });
  await receive(page, 'render3Reading', structuredClone(reading));
}

const cases = [
  ['classic-catalog-keeps-the-classic-panel', async (context) => {
    const { page, errors } = await setup(context, { with3: false });
    assert.equal(await visible(page, '#mode3Bar'), false, 'sem bloco render3, sem troca de modo');
    assert.ok(await visible(page, '#rowScene'));
    assert.equal(await visible(page, '#rowMaterials3'), false);
    assert.equal(await page.locator('#rowLight').getAttribute('data-sheet'), 'sheetLight');
    assert.match(await text(page, '#L_description'), /Refinar imagem/);
    await page.locator('#generateButton').click();
    const gen = (await calls(page)).find((c) => c.name === 'generate');
    assert.ok(gen);
    assert.equal(gen.payload.mode, undefined, 'o clássico não manda mode');
    assert.equal(gen.payload.engine, 'quasar');
    return { page, errors };
  }],

  ['render3-is-the-default-with-name-and-price-only', async (context) => {
    const { page, errors } = await setup(context);
    assert.ok(await visible(page, '#mode3Bar'));
    assert.equal(await text(page, '#mode3Title'), 'Renderizar 3.0');
    assert.equal(await text(page, '#modeSwitch'), 'Motores clássicos →');
    assert.equal(await visible(page, '#rowScene'), false, 'no 3.0 não há Cena: a vista é lida');
    assert.ok(await visible(page, '#rowMaterials3'));
    assert.equal(await text(page, '#rowOutputValue'), 'Rigel 3.0 · 10 nodes');
    assert.equal(await text(page, '#rowLightValue'), 'Original');
    assert.equal(await text(page, '#generateMeta'), '10 nodes');
    assert.equal(await text(page, '#dockOutputText'), 'Rigel 3.0');
    assert.equal(await visible(page, '#toolSun'), false, 'o sol da barra é do clássico');
    assert.match(await text(page, '#L_description'), /^Acrescentar à cena/);
    assert.equal(await page.locator('#prompt').getAttribute('maxlength'), '500');

    await page.locator('#rowOutput').click();
    assert.ok(await sheetOpen(page, 'sheetEngine3'), 'Saída abre os motores 3.0');
    const cards = await page.locator('#engine3Cards button').allTextContents();
    assert.deepEqual(cards, ['Rigel 3.010 nodes', 'Antares 3.015 nodes', 'Altair 3.015 nodes', 'Sirius 3.030 nodes']);
    assert.doesNotMatch(cards.join(' '), /por imagem|opç/i, 'só nome e preço do clique');
    await page.locator('#engine3Cards button', { hasText: 'Sirius' }).click();
    assert.equal(await text(page, '#generateMeta'), '30 nodes');
    await page.locator('#sheetEngine3 [data-close]').click();

    await page.locator('#rowLight').click();
    assert.ok(await sheetOpen(page, 'sheetLight3'), 'Luz abre a folha do 3.0');
    assert.deepEqual(await page.locator('#light3Pills button').allTextContents(), ['Original', 'Dia', 'Entardecer', 'Noite']);
    assert.deepEqual(await page.locator('#fixtures3Pills button').allTextContents(), ['Manter original', 'Acesas', 'Apagadas']);
    await page.locator('#light3Pills button', { hasText: 'Noite' }).click();
    await page.locator('#fixtures3Pills button', { hasText: 'Acesas' }).click();
    await page.locator('#sheetLight3 [data-close]').click();
    assert.equal(await text(page, '#rowLightValue'), 'Noite · Luminárias: acesas');
    assert.match(await text(page, '#dockSummary'), /Noite · Luminárias: acesas/);

    await page.locator('#prompt').fill('vaso de flores sobre a mesa');
    await page.locator('#generateButton').click();
    const gen = (await calls(page)).find((c) => c.name === 'generate');
    assert.ok(gen);
    assert.equal(gen.payload.mode, '3');
    assert.equal(gen.payload.engine3, 'sirius');
    assert.equal(gen.payload.light3, 'noite');
    assert.equal(gen.payload.fixtures3, 'on');
    assert.equal(gen.payload.sceneText, 'vaso de flores sobre a mesa');
    assert.deepEqual(gen.payload.samples3, []);
    assert.equal(gen.payload.readCamera, null, 'sem leitura, nada de câmera de leitura');
    assert.equal(gen.payload.seed, undefined, '3.0 não usa semente');
    return { page, errors };
  }],

  ['read-view-suggests-model-textures-and-sends-them-as-samples', async (context) => {
    const { page, errors } = await setup(context);
    await page.locator('#rowMaterials3').click();
    assert.ok(await sheetOpen(page, 'sheetMaterials3'));
    assert.match(await text(page, '#mat3Note'), /Leia a vista/);
    assert.equal(await text(page, '#read3Button'), 'Ler a vista');
    await page.locator('#sheetMaterials3 [data-close]').click();
    await calls(page);

    await readView(page);
    assert.equal(await visible(page, '#previewOverlay'), false, 'leitura terminada libera o painel');
    assert.ok(await sheetOpen(page, 'sheetMaterials3'), 'a folha volta aberta com as superfícies');
    assert.match(await text(page, '#notice'), /4 superfícies lidas/);
    assert.equal(await text(page, '#read3Button'), 'Ler de novo');
    const names = await page.locator('#mat3List .mname').evaluateAll((els) => els.map((e) => e.firstChild.textContent));
    assert.deepEqual(names, ['Piso', 'Parede do fundo', 'Teto', 'Bancada']);
    assert.match(await text(page, '#mat3List .material-row:first-child small'), /Hoje: porcelanato cinza/);

    // Sugestão: piso ← madeira (up), parede ← reboco (side), teto ← forro
    // (down). A bancada não tem tipo inequívoco: fica de fora.
    assert.equal(await text(page, '#mat3Suggest'), 'Usar as 3 sugestões do modelo');
    const floorOpts = await page.locator('#mat3List .material-row').nth(0).locator('option').allTextContents();
    assert.equal(floorOpts[0], 'Como no projeto');
    assert.ok(floorOpts.includes('Madeira Carvalho · sugerido'));
    assert.ok(floorOpts.includes('Reboco · na vista'));
    assert.ok(floorOpts.includes('Porcelanato Preto'), 'texturas fora da vista também entram');
    const tif = page.locator('#mat3List .material-row').nth(0).locator('option[value="Tijolo_tif"]');
    assert.equal(await tif.isDisabled(), true, 'textura que não sai como jpg/png não é escolhível');

    await page.locator('#mat3Suggest').click();
    assert.equal(await visible(page, '#mat3Suggest'), false);
    assert.equal(await page.locator('#mat3List select').nth(0).inputValue(), 'Madeira_Carvalho');
    assert.equal(await page.locator('#mat3List select').nth(1).inputValue(), 'Reboco');
    assert.equal(await page.locator('#mat3List select').nth(2).inputValue(), 'Forro');
    assert.equal(await text(page, '#rowMaterials3Value'), '3 amostras do modelo');
    if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, 'materials-sheet.png') });

    await page.locator('#mat3List select').nth(3).selectOption('Marmore');
    assert.equal(await text(page, '#rowMaterials3Value'), '4 amostras do modelo');
    // Teto 4: a 5ª não entra.
    await page.locator('#mat3List select').nth(0).selectOption('');
    await page.locator('#mat3List select').nth(0).selectOption('Porcelanato_Preto');
    assert.equal(await text(page, '#rowMaterials3Value'), '4 amostras do modelo');
    await page.locator('#sheetMaterials3 [data-close]').click();
    await calls(page);

    await page.locator('#generateButton').click();
    const gen = (await calls(page)).find((c) => c.name === 'generate');
    assert.ok(gen);
    assert.deepEqual(gen.payload.readCamera, CAMERA, 'a câmera da leitura vai junto (o Ruby confere se a vista é a mesma)');
    const byNome = Object.fromEntries(gen.payload.samples3.map((s) => [s.nome, s]));
    assert.equal(gen.payload.samples3.length, 4);
    assert.deepEqual(byNome.Piso, { nome: 'Piso', material: 'Porcelanato_Preto', surface: 'the floor', where: 'bottom of image 1' });
    assert.equal(byNome['Parede do fundo'].material, 'Reboco');
    assert.equal(byNome.Bancada.surface, 'the countertop');
    return { page, errors };
  }],

  ['new-reading-drops-samples-the-view-does-not-have', async (context) => {
    const { page, errors } = await setup(context);
    await readView(page);
    await page.locator('#mat3Suggest').click();
    await page.locator('#sheetMaterials3 [data-close]').click();
    // Outra vista: só o piso aparece.
    const other = { ...structuredClone(READING), surfaces: [{ nome: 'piso', material: 'madeira', surface: 'the floor', where: 'lower half of image 1' }], camera: { ...CAMERA, eye: [0, 0, 60] } };
    await readView(page, other);
    assert.equal(await text(page, '#rowMaterials3Value'), '1 amostra do modelo', 'parede e teto saem; o piso fica (nome sem caixa)');
    await page.locator('#sheetMaterials3 [data-close]').click();
    await calls(page);
    await page.locator('#generateButton').click();
    const gen = (await calls(page)).find((c) => c.name === 'generate');
    assert.deepEqual(gen.payload.samples3, [{ nome: 'Piso', material: 'Madeira_Carvalho', surface: 'the floor', where: 'lower half of image 1' }], 'o "onde" é o da leitura nova');
    // Gerando, ler a vista fica bloqueado; a geração é cancelada.
    assert.equal(await page.locator('#read3Button').isDisabled(), true);
    await receive(page, 'status', { stage: 'idle', cancelled: true });

    // Leitura que falha: avisa, não apaga a escolha, e a geração vai sem
    // câmera de leitura (o Ruby só liga pelo nome na leitura da geração).
    await readView(page, { ...structuredClone(READING), surfaces: [], readingOk: false, materials: [] });
    assert.match(await text(page, '#notice'), /Não deu pra ler/);
    assert.match(await text(page, '#mat3Note'), /Não deu pra ler/);
    await page.locator('#sheetMaterials3 [data-close]').click();
    await calls(page);
    await page.locator('#generateButton').click();
    const gen2 = (await calls(page)).find((c) => c.name === 'generate');
    assert.equal(gen2.payload.readCamera, null);
    assert.deepEqual(gen2.payload.samples3, [{ nome: 'Piso', material: 'Madeira_Carvalho', surface: '', where: '' }]);
    return { page, errors };
  }],

  ['rigel-delivers-one-image-without-the-options-strip', async (context) => {
    const { page, errors } = await setup(context);
    await receive(page, 'result', result3());
    await page.waitForFunction(() => document.getElementById('resultImage').naturalWidth > 0);
    assert.equal(await visible(page, '#options3'), false, 'uma imagem: sem tira de opções');
    assert.equal(await page.locator('#resultImage').getAttribute('src'), optionUrls[0]);
    assert.equal(await visible(page, '#variationButton'), false, 'o 3.0 não tem variação ancorada');
    return { page, errors };
  }],

  ['two-options-side-by-side-and-the-choice-goes-to-the-file', async (context) => {
    const { page, errors } = await setup(context);
    await receive(page, 'result', result3Two());
    await page.waitForFunction(() => document.getElementById('resultImage').naturalWidth > 0);
    assert.ok(await visible(page, '#options3'));
    assert.deepEqual(await page.locator('#options3 button span').allTextContents(), ['Opção 1', 'Opção 2']);
    assert.equal(await page.locator('#options3 button').nth(0).getAttribute('aria-checked'), 'true');
    assert.equal(await visible(page, '#variationButton'), false, 'o 3.0 não tem variação ancorada');
    await calls(page);
    await page.locator('#options3 button').nth(1).click();
    const sent = await calls(page);
    const pick = sent.find((c) => c.name === 'render3Option');
    assert.deepEqual(pick && pick.payload, { id: 'r3-a', index: 1 });
    assert.equal(await page.locator('#resultImage').getAttribute('src'), optionUrls[1]);
    assert.equal(await page.locator('#options3 button').nth(1).getAttribute('aria-checked'), 'true');
    if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, 'rigel-options-strip.png') });
    const current = await page.evaluate(() => ({ renderId: model.result.renderId, optionIndex: model.result.optionIndex }));
    assert.deepEqual(current, { renderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', optionIndex: 1 }, 'Editar/Ampliar/Animar seguem a opção escolhida');

    // Uma opção falhou: uma só imagem, sem tira, e o aviso do estorno.
    await receive(page, 'result', result3Two({
      id: 'r3-b', options: [result3Two().options[0]], failedOptions: 1, refunded: 10, nodesCharged: 10,
    }));
    assert.equal(await visible(page, '#options3'), false);
    assert.match(await text(page, '#notice'), /Uma das opções falhou; devolvemos 10 nodes/);
    return { page, errors };
  }],

  ['mode-switch-goes-to-the-classic-engines-and-back', async (context) => {
    const { page, errors } = await setup(context);
    await page.locator('#modeSwitch').click();
    assert.equal(await text(page, '#mode3Title'), 'Motores clássicos');
    assert.equal(await text(page, '#modeSwitch'), '← Renderizar 3.0');
    assert.ok(await visible(page, '#rowScene'));
    assert.equal(await visible(page, '#rowMaterials3'), false);
    assert.ok(await visible(page, '#toolSun'));
    assert.equal(await page.locator('#rowOutput').getAttribute('data-sheet'), 'sheetOutput');
    assert.match(await text(page, '#rowOutputValue'), /Quasar 2K · 20 nodes/);
    assert.match(await text(page, '#L_description'), /Refinar imagem/);
    assert.equal(await page.locator('#prompt').getAttribute('maxlength'), null);
    await page.waitForTimeout(450);
    const persisted = (await calls(page)).filter((c) => c.name === 'persistState').pop();
    assert.equal(persisted && persisted.payload.renderMode, 'classic', 'a escolha do modo persiste');
    assert.equal(persisted.payload.samples3, undefined, 'amostras são do modelo: não persistem no painel');
    await page.locator('#generateButton').click();
    const gen = (await calls(page)).find((c) => c.name === 'generate');
    assert.equal(gen.payload.mode, undefined);
    assert.equal(gen.payload.engine, 'quasar');
    await receive(page, 'status', { stage: 'idle' });
    await page.locator('#modeSwitch').click();
    assert.equal(await text(page, '#mode3Title'), 'Renderizar 3.0');
    assert.equal(await text(page, '#rowOutputValue'), 'Rigel 3.0 · 10 nodes');
    return { page, errors };
  }],

  ['batch-reads-each-scene-and-saves-both-options', async (context) => {
    const { page, errors } = await setup(context);
    await readView(page);
    await page.locator('#mat3Suggest').click();
    await page.locator('#sheetMaterials3 [data-close]').click();
    await page.locator('.seg[data-tab="scenes"]').click();
    await page.locator('#scenesPills button').nth(0).click();
    await page.locator('#scenesPills button').nth(1).click();
    assert.equal(await text(page, '#dockOutputText'), 'Rigel 3.0 · 10 nodes por cena');
    assert.equal(await text(page, '#batchMeta'), '20 nodes');
    assert.match(await text(page, '#batchNote'), /Cada cena é lida na hora/);
    await calls(page);
    await page.locator('#batchButton').click();
    const batch = (await calls(page)).find((c) => c.name === 'generateBatch');
    assert.ok(batch);
    assert.equal(batch.payload.mode, '3');
    assert.equal(batch.payload.readCamera, null, 'no lote cada cena tem a própria leitura');
    assert.equal(batch.payload.scenes.length, 2);
    assert.equal(batch.payload.samples3.length, 3);
    await receive(page, 'batchDone', {
      results: [result3Two({ sceneName: 'Cozinha' }), result3({ id: 'r3-c', sceneName: 'Sala' })],
      errors: [], total: 2,
    });
    await page.locator('#batchSaveButton').click();
    const save = (await calls(page)).find((c) => c.name === 'saveBatch');
    assert.ok(save);
    assert.deepEqual(save.payload.items.map((i) => [i.sceneName, i.option || 0, i.url]), [
      ['Cozinha', 1, optionUrls[0]], ['Cozinha', 2, optionUrls[1]], ['Sala', 0, optionUrls[0]],
    ]);
    return { page, errors };
  }],

  ['style-lock-in-3-0-keeps-the-settings-without-a-seed', async (context) => {
    const { page, errors } = await setup(context);
    assert.equal(await visible(page, '#styleCard'), false, 'antes do 1º render o cartão não ocupa a tela');
    await readView(page);
    await page.locator('#mat3Suggest').click();
    await page.locator('#sheetMaterials3 [data-close]').click();
    await page.locator('#rowLight').click();
    await page.locator('#light3Pills button', { hasText: 'Entardecer' }).click();
    await page.locator('#sheetLight3 [data-close]').click();
    await receive(page, 'result', result3());
    assert.ok(await visible(page, '#styleCard'));
    assert.equal(await text(page, '#styleTitle'), 'Ajustes do projeto');
    assert.equal(await text(page, '#styleLockButton'), 'Travar ajustes');
    assert.equal(await page.locator('#styleLockButton').isDisabled(), false, 'sem semente e mesmo assim trava');
    await page.locator('#prompt').fill('cortina de linho');
    await calls(page);
    await page.locator('#styleLockButton').click();
    const save = (await calls(page)).find((c) => c.name === 'saveProjectStyle');
    assert.ok(save);
    assert.equal(save.payload.mode, '3');
    assert.equal(save.payload.seed, null);
    assert.equal(save.payload.preset.engine3, 'rigel');
    assert.equal(save.payload.preset.light3, 'entardecer');
    assert.equal(save.payload.preset.sceneText, 'cortina de linho');
    assert.deepEqual(Object.keys(save.payload.preset.samples3).sort(), ['Parede do fundo', 'Piso', 'Teto']);
    const style = { seed: null, mode: '3', preset: save.payload.preset, thumb: optionUrls[0], renderId: 'x', createdAt: 1, version: '2.0.0' };
    await receive(page, 'projectStyle', { style, saved: true });
    assert.equal(await text(page, '#styleTitle'), 'Ajustes travados');
    assert.match(await text(page, '#styleSub'), /Rigel 3.0 · Entardecer · 3 amostras do modelo/);
    assert.equal(await text(page, '#styleSeed'), '');
    assert.match(await text(page, '#dockSummary'), /^Ajustes travados/);
    return { page, errors };
  }],

  ['locked-file-brings-back-3-0-settings-on-open', async (context) => {
    const preset = {
      mode: '3', engine3: 'antares', light3: 'noite', fixtures3: 'on', sceneText: 'plantas na varanda',
      samples3: { Piso: { material: 'Madeira_Carvalho', surface: 'the floor', where: 'bottom of image 1' } },
    };
    const style = { seed: null, mode: '3', preset, thumb: '', renderId: '', createdAt: 1, version: '2.0.0' };
    const { page, errors } = await setup(context, { projectStyle: style });
    assert.match(await text(page, '#notice'), /estilo|ajustes/i);
    assert.equal(await text(page, '#rowOutputValue'), 'Antares 3.0 · 15 nodes');
    assert.equal(await text(page, '#rowLightValue'), 'Noite · Luminárias: acesas');
    assert.equal(await text(page, '#rowMaterials3Value'), '1 amostra do modelo');
    assert.equal(await page.locator('#prompt').inputValue(), 'plantas na varanda');
    // Sem leitura nesta sessão: a amostra vai sem "onde" (o Ruby liga pelo
    // nome na leitura da própria geração, ou pula).
    await page.locator('#generateButton').click();
    const gen = (await calls(page)).find((c) => c.name === 'generate');
    assert.deepEqual(gen.payload.samples3, [{ nome: 'Piso', material: 'Madeira_Carvalho', surface: '', where: '' }]);
    assert.equal(gen.payload.engine3, 'antares');
    return { page, errors };
  }],

  ['history-and-journal-name-the-3-0-engine', async (context) => {
    const { page, errors } = await setup(context);
    await receive(page, 'history', { renders: [
      { id: 'h1', engine: 'mai27flash', resolution: '2k', created_at: '2026-12-03T12:00:00Z', preview_url: optionUrls[0], output_url: optionUrls[0] },
      { id: 'h2', engine: 'seedream55', resolution: '2k', created_at: '2026-12-03T11:00:00Z', preview_url: optionUrls[1], output_url: optionUrls[1] },
    ] });
    const titles = await page.locator('#historyGrid img').evaluateAll((imgs) => imgs.map((i) => i.title));
    assert.match(titles[0], /^Rigel 3\.0 · 2K · /);
    assert.match(titles[1], /^Antares 3\.0 · 2K · /);
    await receive(page, 'journal', { entries: [result3Two({ optionIndex: 1, outputUrl: optionUrls[1] })], account: 'fixture@example.invalid' });
    const journal = await page.evaluate(() => Array.from(document.querySelectorAll('#journalList .rev .s')).map((e) => e.firstChild.textContent));
    assert.ok(journal.some((s) => /Rigel 3\.0/.test(s) && /Opção 2/.test(s)), `diário diz motor e opção: ${journal.join(' | ')}`);
    return { page, errors };
  }],

  ['english-render3-strings', async (context) => {
    const { page, errors } = await setup(context, { locale: 'en' });
    assert.equal(await text(page, '#mode3Title'), 'Render 3.0');
    assert.equal(await text(page, '#modeSwitch'), 'Classic engines →');
    assert.match(await text(page, '#L_description'), /^Add to the scene/);
    await page.locator('#rowLight').click();
    assert.deepEqual(await page.locator('#light3Pills button').allTextContents(), ['Original', 'Day', 'Late afternoon', 'Night']);
    assert.deepEqual(await page.locator('#fixtures3Pills button').allTextContents(), ['Keep original', 'On', 'Off']);
    await page.locator('#fixtures3Pills button', { hasText: 'Off' }).click();
    await page.locator('#sheetLight3 [data-close]').click();
    assert.equal(await text(page, '#rowLightValue'), 'Original · Light fixtures: off');
    await readView(page);
    assert.match(await text(page, '#notice'), /4 surfaces read/);
    assert.equal(await text(page, '#mat3Suggest'), 'Use the 3 suggestions from the model');
    await receive(page, 'result', result3Two());
    assert.deepEqual(await page.locator('#options3 button span').allTextContents(), ['Option 1', 'Option 2']);
    return { page, errors };
  }],
];

if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
// SKETCHUP_TEST_CHANNEL=chrome usa o Chrome instalado (sem `playwright install`).
const channel = process.env.SKETCHUP_TEST_CHANNEL;
const browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
let failed = 0;
try {
  for (const [name, test] of cases) {
    const context = await browser.newContext({ viewport: { width: 440, height: 780 } });
    try {
      const { page, errors } = await test(context);
      assert.deepEqual(errors, [], 'o painel não pode lançar erros de JavaScript');
      if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage: true });
      process.stdout.write(`PASS ${name}\n`);
    } catch (error) {
      failed += 1;
      process.stderr.write(`FAIL ${name}: ${error.stack || error.message}\n`);
      const page = context.pages()[0];
      if (screenshotDir && page) await page.screenshot({ path: path.join(screenshotDir, `${name}-failed.png`), fullPage: true }).catch(() => {});
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
process.stdout.write(`${cases.length - failed}/${cases.length} verificações do Renderizar 3.0 passaram. Nenhuma requisição externa foi enviada.\n`);
if (failed) process.exitCode = 1;
