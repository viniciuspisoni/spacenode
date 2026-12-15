// scripts/bakeoff/report.ts
//
// Monta o que sai de uma rodada do bake-off, em bakeoff-output/<rodada>/:
//   summary.csv     números por motor (spec, Fase 2)
//   report.html     avaliação cega: print à esquerda, duas saídas anônimas à direita
//   pairs/          cópias das imagens com nome neutro (o nome do arquivo não entrega o motor)
//   votes.csv       modelo vazio dos votos (a página exporta o preenchido)
//   pairs-key.json  o gabarito: qual motor é A e qual é B em cada par — NÃO abrir antes de votar
//
// Uso (na raiz do projeto):
//   npx tsx scripts/bakeoff/report.ts --run=smoke
//
// Os CSV usam ponto e vírgula e vírgula decimal (abrem direto no Excel em pt-BR).
// Não chama fornecedor nem banco: só lê a pasta da rodada.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import sharp from 'sharp'
import { arg, readJson, runDir, writeJson } from './lib/env'
import { ENGINES, ENGINE_ORDER, type BakeoffEngineId } from './engines'
import { listResults, type ScoreFile } from './score'
import { caseDir, type CaseSnapshot } from './lib/cases'
import type { GenResult } from './lib/generate'

interface Scored { dir: string; result: GenResult; score: ScoreFile | null }

const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex')
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const percentile = (xs: number[], p: number) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]
}
const present = <T,>(v: T | null | undefined): v is T => v !== null && v !== undefined

const fmt = (v: number | null, digits = 3) => (v === null ? '' : v.toFixed(digits).replace('.', ','))
const pct = (v: number | null) => (v === null ? '' : `${(v * 100).toFixed(1).replace('.', ',')}%`)
const csvCell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
const csv = (rows: string[][]) => rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n'

export function summaryRows(items: Scored[]): string[][] {
  const header = [
    'motor', 'modelo', 'papel', 'geracoes', 'ok', 'taxa_falha',
    'geo_mediana', 'geo_abaixo_0_5', 'geo_alinhado_mediana', 'geo_alinhado_abaixo_0_5',
    'semantica_media', 'materiais_medio', 'material_alterado', 'auditorias',
    'latencia_p50_s', 'latencia_p90_s', 'custo_medio_usd', 'custo_estimado', 'formato_recusado_em_producao',
  ]
  const rows = [header]
  for (const id of ENGINE_ORDER) {
    const mine = items.filter(i => i.result.engine === id)
    if (!mine.length) continue
    const ok = mine.filter(i => i.result.ok)
    const geo = ok.map(i => i.score?.geometry?.raw.score).filter(present)
    const aligned = ok.map(i => i.score?.geometry?.aligned.score).filter(present)
    const audits = ok.map(i => i.score?.audit).filter(present)
    const materials = audits.map(a => a.attributes?.materiais).filter(present)
    const latency = ok.map(i => i.result.latencyMs).filter(present).map(ms => ms / 1000)
    const cost = ok.map(i => i.result.usd).filter(present)
    const share = (xs: number[], test: (x: number) => boolean) => (xs.length ? xs.filter(test).length / xs.length : null)
    rows.push([
      id, ENGINES[id].model, ENGINES[id].role === 'baseline' ? 'baseline' : 'candidato',
      String(mine.length), String(ok.length), pct((mine.length - ok.length) / mine.length),
      fmt(median(geo)), pct(share(geo, x => x < 0.5)), fmt(median(aligned)), pct(share(aligned, x => x < 0.5)),
      fmt(mean(audits.map(a => a.score))), fmt(mean(materials), 2),
      pct(audits.length ? audits.filter(a => a.material_changed === true).length / audits.length : null), String(audits.length),
      fmt(percentile(latency, 0.5), 1), fmt(percentile(latency, 0.9), 1),
      fmt(mean(cost)), pct(ok.length ? ok.filter(i => i.result.usdSource === 'estimate').length / ok.length : null),
      pct(ok.length ? ok.filter(i => i.result.productionWouldReject).length / ok.length : null),
    ])
  }
  return rows
}

/** Melhor das execuções de um motor num caso: pela auditoria semântica (spec
 *  §4.3); empate ou sem auditoria, pelo geometry score alinhado; depois, a
 *  primeira seed. */
export function pickBest(items: Scored[]): Scored | null {
  const ok = items.filter(i => i.result.ok && i.result.output)
  if (!ok.length) return null
  return [...ok].sort((a, b) =>
    (b.score?.audit?.score ?? -1) - (a.score?.audit?.score ?? -1) ||
    (b.score?.geometry?.aligned.score ?? -1) - (a.score?.geometry?.aligned.score ?? -1) ||
    a.result.seed - b.result.seed,
  )[0]
}

async function jpeg(src: string, dest: string, longSide = 2560): Promise<void> {
  await sharp(src).rotate().resize(longSide, longSide, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toFile(dest)
}

const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))

function requestSummary(c: CaseSnapshot): string[] {
  const out: string[] = [c.projectType === 'exterior' ? 'Exterior' : 'Interior']
  if (c.kind === 'vista') return ['Spaces — nova vista: a saída deve seguir a geometria e a câmera do print']
  if (c.kind === 'planta') return ['Planta humanizada: o traço da planta deve ser preservado']
  const cfg = c.config ?? {}
  const light = typeof cfg.lighting === 'string' && cfg.lighting && cfg.lighting !== 'Preservar Original' ? cfg.lighting : null
  out.push(light ? `Luz pedida: ${light}` : 'Luz: preservar a do print')
  const bg = typeof cfg.background === 'string' && cfg.background !== 'Preservar Original' ? cfg.background : null
  if (bg) out.push(`Contexto: ${bg}`)
  const scene = Array.isArray(cfg.sceneElements) ? cfg.sceneElements.filter((s): s is string => typeof s === 'string') : []
  if (scene.length) out.push(`Elementos de cena: ${scene.join(', ')}`)
  const materials = cfg.materials && typeof cfg.materials === 'object' ? Object.entries(cfg.materials as Record<string, unknown>).filter(([, v]) => typeof v === 'string' && v.trim()) : []
  for (const [field, value] of materials) out.push(`Material — ${field}: ${String(value)}`)
  if (c.userPrompt) out.push(`Pedido em texto: ${c.userPrompt}`)
  return out
}

interface PairView {
  id: string
  request: string[]
  input: string
  refs: { label: string; file: string }[]
  a: string
  b: string
}

function page(run: string, pairs: PairView[], missing: string[]): string {
  const data = JSON.stringify(pairs).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>spacenode — avaliação cega de motores (${esc(run)})</title>
<style>
  :root { --ink:#141414; --muted:#6b6b6b; --line:#dedede; --bg:#f6f6f4; --card:#fff; --accent:#141414; --done:#1f7a4d; }
  * { box-sizing: border-box; }
  html { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); background: var(--bg); }
  body { margin: 0; padding: 0 20px 96px; }
  header { max-width: 1500px; margin: 0 auto; padding: 28px 0 8px; }
  h1 { font-size: 20px; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.01em; }
  header p { margin: 4px 0; color: var(--muted); font-size: 14px; line-height: 1.5; max-width: 900px; }
  .who { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 16px 0 4px; }
  .who input { font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; min-width: 220px; background: var(--card); }
  button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; }
  button.ghost { background: transparent; color: var(--ink); border-color: var(--line); }
  main { max-width: 1500px; margin: 0 auto; }
  .pair { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin: 18px 0; }
  .pair.done { border-color: var(--done); }
  .pair h2 { font-size: 14px; font-weight: 600; margin: 0 0 10px; display: flex; gap: 10px; align-items: baseline; }
  .pair h2 span { color: var(--muted); font-weight: 400; }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
  figure { margin: 0; min-width: 0; }
  figure img { width: 100%; height: auto; display: block; border-radius: 6px; cursor: zoom-in; background: #eee; }
  figcaption { font-size: 12px; color: var(--muted); margin: 6px 2px 0; text-transform: uppercase; letter-spacing: 0.06em; }
  .refs { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .refs figure { width: 84px; }
  .refs figcaption { font-size: 10px; text-transform: none; letter-spacing: 0; }
  .request { margin: 10px 2px 0; padding: 0; list-style: none; font-size: 13px; color: var(--muted); line-height: 1.5; overflow-wrap: anywhere; }
  .questions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 14px; }
  fieldset { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; margin: 0; min-width: 0; }
  legend { font-size: 13px; font-weight: 600; padding: 0 4px; }
  label.opt { display: inline-flex; align-items: center; gap: 6px; margin: 4px 12px 4px 0; font-size: 14px; cursor: pointer; }
  textarea { width: 100%; margin-top: 12px; font: inherit; font-size: 13px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; resize: vertical; min-height: 38px; }
  .bar { position: fixed; left: 0; right: 0; bottom: 0; background: var(--card); border-top: 1px solid var(--line); padding: 10px 20px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; font-size: 14px; }
  .missing { font-size: 13px; color: var(--muted); margin: 18px 0; }
  #zoom { position: fixed; inset: 0; background: rgba(12,12,12,.94); display: none; flex-direction: column; z-index: 10; }
  #zoom.open { display: flex; }
  #zoom .tabs { display: flex; gap: 8px; padding: 10px; justify-content: center; flex-wrap: wrap; }
  #zoom .tabs button { background: transparent; border-color: #555; color: #ddd; }
  #zoom .tabs button.on { background: #fff; color: #111; border-color: #fff; }
  #zoom .stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 0 10px 10px; }
  #zoom img { max-width: 100%; max-height: 100%; object-fit: contain; cursor: zoom-out; }
  @media (max-width: 900px) { .grid, .questions { grid-template-columns: minmax(0, 1fr); } }
</style>
</head>
<body>
<header>
  <h1>spacenode — avaliação cega de motores</h1>
  <p>Rodada <strong>${esc(run)}</strong> · ${pairs.length} pares. Cada par mostra o print e duas saídas anônimas. A ordem A/B é sorteada por par e os pares estão embaralhados. Clique em qualquer imagem para ampliar e alternar entre print, A e B no mesmo lugar (teclas 1, 2, 3; Esc fecha).</p>
  <p>Os votos ficam salvos neste navegador. No fim, exporte o <code>votes.csv</code> e guarde na pasta da rodada.</p>
  <div class="who">
    <label for="evaluator">Avaliador</label>
    <input id="evaluator" placeholder="seu nome" autocomplete="off">
  </div>
</header>
<main id="pairs"></main>
${missing.length ? `<main><p class="missing">Sem par (algum lado não gerou imagem): ${missing.map(esc).join(' · ')}</p></main>` : ''}
<div class="bar">
  <span id="progress"></span>
  <span><button class="ghost" id="clear">Limpar meus votos</button> <button id="export">Exportar votes.csv</button></span>
</div>
<div id="zoom" role="dialog" aria-label="Imagem ampliada">
  <div class="tabs"><button data-k="input">1 · Print</button><button data-k="a">2 · Saída A</button><button data-k="b">3 · Saída B</button><button data-k="close" class="ghost">Fechar (Esc)</button></div>
  <div class="stage"><img alt=""></div>
</div>
<script>
const RUN = ${JSON.stringify(run)};
const PAIRS = ${data};
const QUESTIONS = [
  { key: 'q1', title: '1. Qual é mais fiel ao projeto?', options: ['A', 'B', 'empate'] },
  { key: 'q2', title: '2. Qual você entregaria ao cliente?', options: ['A', 'B', 'empate'] },
  { key: 'q3', title: '3. Alguma inventou ou removeu elemento?', options: ['A', 'B', 'ambas', 'nenhuma'] },
];
const who = document.getElementById('evaluator');
who.value = localStorage.getItem('bakeoff:evaluator') || '';
const storeKey = () => 'bakeoff:' + RUN + ':' + (who.value.trim() || 'anonimo');
let votes = {};
const load = () => { try { votes = JSON.parse(localStorage.getItem(storeKey()) || '{}'); } catch { votes = {}; } };
const save = () => localStorage.setItem(storeKey(), JSON.stringify(votes));
const complete = id => QUESTIONS.every(q => votes[id] && votes[id][q.key]);

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (k === 'text') node.textContent = v; else node.setAttribute(k, v); }
  for (const child of children || []) node.appendChild(child);
  return node;
}
function figure(src, caption, pair, key) {
  const img = el('img', { src, alt: caption, loading: 'lazy' });
  if (pair) img.addEventListener('click', () => openZoom(pair, key));
  return el('figure', {}, [img, el('figcaption', { text: caption })]);
}
function render() {
  load();
  const root = document.getElementById('pairs');
  root.textContent = '';
  PAIRS.forEach((pair, index) => {
    const section = el('section', { class: 'pair' + (complete(pair.id) ? ' done' : ''), id: 'p-' + pair.id });
    section.appendChild(el('h2', {}, [el('strong', { text: 'Par ' + (index + 1) + ' de ' + PAIRS.length }), el('span', { text: pair.id })]));
    const left = el('div', {}, [figure(pair.input, 'Print', pair, 'input')]);
    if (pair.refs.length) left.appendChild(el('div', { class: 'refs' }, pair.refs.map(r => figure(r.file, r.label))));
    left.appendChild(el('ul', { class: 'request' }, pair.request.map(line => el('li', { text: line }))));
    section.appendChild(el('div', { class: 'grid' }, [left, figure(pair.a, 'Saída A', pair, 'a'), figure(pair.b, 'Saída B', pair, 'b')]));
    const questions = el('div', { class: 'questions' });
    for (const q of QUESTIONS) {
      const field = el('fieldset', {}, [el('legend', { text: q.title })]);
      for (const option of q.options) {
        const input = el('input', { type: 'radio', name: pair.id + '-' + q.key, value: option });
        if (votes[pair.id] && votes[pair.id][q.key] === option) input.checked = true;
        input.addEventListener('change', () => {
          votes[pair.id] = Object.assign({}, votes[pair.id], { [q.key]: option });
          save(); section.classList.toggle('done', complete(pair.id)); progress();
        });
        field.appendChild(el('label', { class: 'opt' }, [input, document.createTextNode(option)]));
      }
      questions.appendChild(field);
    }
    section.appendChild(questions);
    const note = el('textarea', { placeholder: 'Observação (opcional): o que pesou na escolha', 'aria-label': 'Observação do par ' + (index + 1) });
    note.value = (votes[pair.id] && votes[pair.id].note) || '';
    note.addEventListener('input', () => { votes[pair.id] = Object.assign({}, votes[pair.id], { note: note.value }); save(); });
    section.appendChild(note);
    root.appendChild(section);
  });
  progress();
}
function progress() {
  const done = PAIRS.filter(p => complete(p.id)).length;
  document.getElementById('progress').textContent = done + ' de ' + PAIRS.length + ' pares respondidos';
}
who.addEventListener('change', () => { localStorage.setItem('bakeoff:evaluator', who.value.trim()); render(); });
document.getElementById('clear').addEventListener('click', () => {
  if (window.confirm('Apagar os votos deste avaliador nesta rodada?')) { votes = {}; save(); render(); }
});
document.getElementById('export').addEventListener('click', () => {
  const cell = v => { v = String(v == null ? '' : v); return /[;"\\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['pair_id', 'avaliador', 'q1_fidelidade', 'q2_entrega', 'q3_inventou_ou_removeu', 'observacao']];
  for (const p of PAIRS) { const v = votes[p.id] || {}; rows.push([p.id, who.value.trim(), v.q1, v.q2, v.q3, v.note]); }
  const blob = new Blob(['\\ufeff' + rows.map(r => r.map(cell).join(';')).join('\\r\\n') + '\\r\\n'], { type: 'text/csv;charset=utf-8' });
  const link = el('a', { href: URL.createObjectURL(blob), download: 'votes-' + (who.value.trim() || 'anonimo').replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.csv' });
  document.body.appendChild(link); link.click(); link.remove();
});
const zoom = document.getElementById('zoom');
let zoomPair = null;
function showZoom(key) {
  zoom.querySelector('img').src = zoomPair[key];
  zoom.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.k === key));
}
function openZoom(pair, key) { zoomPair = pair; zoom.classList.add('open'); showZoom(key); }
function closeZoom() { zoom.classList.remove('open'); zoomPair = null; }
zoom.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => (b.dataset.k === 'close' ? closeZoom() : showZoom(b.dataset.k))));
zoom.querySelector('img').addEventListener('click', closeZoom);
document.addEventListener('keydown', e => {
  if (!zoomPair) return;
  if (e.key === 'Escape') closeZoom();
  if (e.key === '1') showZoom('input');
  if (e.key === '2') showZoom('a');
  if (e.key === '3') showZoom('b');
});
render();
</script>
</body>
</html>
`
}

export async function buildReport(run: string): Promise<{ html: string; summary: string; pairs: number }> {
  const root = runDir(run)
  const items: Scored[] = listResults(run).map(({ dir, result }) => ({ dir, result, score: readJson<ScoreFile>(path.join(dir, 'score.json')) }))
  if (!items.length) throw new Error(`rodada "${run}" sem gerações em ${root}`)

  const summary = path.join(root, 'summary.csv')
  fs.writeFileSync(summary, '\ufeff' + csv(summaryRows(items)))

  const pairsDir = path.join(root, 'pairs')
  fs.rmSync(pairsDir, { recursive: true, force: true })
  fs.mkdirSync(pairsDir, { recursive: true })

  const views: PairView[] = []
  const key: Record<string, unknown> = {}
  const missing: string[] = []
  const caseIds = [...new Set(items.map(i => i.result.caseId))]
  for (const caseId of caseIds) {
    const c = readJson<CaseSnapshot>(path.join(caseDir(caseId), 'case.json'))
    const input = c?.images.find(i => i.role === 'input')
    if (!c || !input) continue
    const ofCase = items.filter(i => i.result.caseId === caseId)
    const vega = pickBest(ofCase.filter(i => i.result.engine === 'vega'))
    const rivals = ENGINE_ORDER.filter(e => e !== 'vega' && ofCase.some(i => i.result.engine === e))
    if (!vega) { missing.push(`${caseId.slice(0, 8)}: sem saída do Vega`); continue }

    const stem = hash(`${run}:${caseId}:input`).slice(0, 10)
    await jpeg(input.file, path.join(pairsDir, `${stem}-print.jpg`))
    const refs: PairView['refs'] = []
    for (const [n, ref] of c.images.filter(i => i.role !== 'input').entries()) {
      const file = `${stem}-ref${n + 1}.jpg`
      await jpeg(ref.file, path.join(pairsDir, file), 640)
      refs.push({ label: ref.role === 'material' ? `amostra: ${ref.field}` : 'identidade', file: `pairs/${file}` })
    }

    for (const rival of rivals) {
      const best = pickBest(ofCase.filter(i => i.result.engine === rival))
      if (!best) { missing.push(`${caseId.slice(0, 8)}: sem saída de ${rival}`); continue }
      const id = hash(`${run}:${caseId}:${rival}`).slice(0, 10)
      // Lado sorteado por par, de forma reprodutível (o gabarito fica no pairs-key.json).
      const vegaIsA = parseInt(hash(`side:${id}`).slice(0, 2), 16) % 2 === 0
      const [a, b] = vegaIsA ? [vega, best] : [best, vega]
      await jpeg(a.result.output!.file, path.join(pairsDir, `${id}-a.jpg`))
      await jpeg(b.result.output!.file, path.join(pairsDir, `${id}-b.jpg`))
      views.push({
        id, request: requestSummary(c), input: `pairs/${stem}-print.jpg`, refs,
        a: `pairs/${id}-a.jpg`, b: `pairs/${id}-b.jpg`,
      })
      const side = (s: Scored) => ({ engine: s.result.engine as BakeoffEngineId, model: s.result.model, seed: s.result.seed, semantic: s.score?.audit?.score ?? null })
      key[id] = { caseId, block: c.block, kind: c.kind, candidate: rival, A: side(a), B: side(b) }
    }
  }
  // Embaralha (reprodutível): pares do mesmo caso não ficam em sequência.
  views.sort((x, y) => hash(`order:${x.id}`).localeCompare(hash(`order:${y.id}`)))

  const html = path.join(root, 'report.html')
  fs.writeFileSync(html, page(run, views, missing))
  writeJson(path.join(root, 'pairs-key.json'), key)
  fs.writeFileSync(path.join(root, 'votes.csv'), '\ufeff' + csv([
    ['pair_id', 'avaliador', 'q1_fidelidade', 'q2_entrega', 'q3_inventou_ou_removeu', 'observacao'],
    ...views.map(v => [v.id, '', '', '', '', '']),
  ]))
  return { html, summary, pairs: views.length }
}

async function main(): Promise<void> {
  const run = arg('run')
  if (!run) throw new Error('uso: report.ts --run=<rodada>')
  const out = await buildReport(run)
  console.log(`[report] ${out.pairs} pares → ${out.html}`)
  console.log(`[report] resumo → ${out.summary}`)
}

if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  main().catch(err => { console.error(`[report] ${(err as Error).message}`); process.exit(1) })
}
