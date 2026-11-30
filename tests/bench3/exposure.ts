// Teste de luz (28/11): todo motor devolve o render mais escuro que o print
// (mediana de luminância 10 a 72 pontos abaixo) e "luz" foi o motivo nº 1 de
// reprovação do dono. Aqui vai a correção mais barata possível — grátis, em
// sharp, depois da geração: uma curva de potência por canal que só clareia,
// preserva preto e branco, e leva a mediana do render parte do caminho até a
// do print. A página cega compara render cru × corrigido lado a lado.

import sharp from 'sharp'
import { blindId, shuffleSeeded } from './labels-page'

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** Mediana de luminância (0..255) numa miniatura. */
export async function medianLuma(input: Buffer | string): Promise<number> {
  const { data } = await sharp(input).resize(256, 256, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const l: number[] = []
  for (let i = 0; i < data.length; i += 3) l.push(luma(data[i], data[i + 1], data[i + 2]))
  l.sort((a, b) => a - b)
  return l[l.length >> 1]
}

/** Expoente que leva a mediana `from` até `to` (0..255); só clareia, com limite. */
export function brightenGamma(from: number, to: number, minGamma = 0.6): number {
  if (to <= from || from <= 0) return 1
  const g = Math.log(to / 255) / Math.log(from / 255)
  return Math.max(minGamma, Math.min(1, g))
}

export interface ExposureFix { png: Buffer; gamma: number; before: number; after: number; target: number }

/**
 * Casa a exposição do render com a do print original.
 * strength = fração da distância de medianas a percorrer (1 = igual ao print).
 */
export async function matchExposure(render: Buffer, original: Buffer | string, strength = 0.6): Promise<ExposureFix> {
  const before = await medianLuma(render)
  const ref = await medianLuma(original)
  const target = before + Math.max(0, ref - before) * strength
  const gamma = brightenGamma(before, target)
  const lut = new Uint8Array(256)
  for (let v = 0; v < 256; v++) lut[v] = Math.round(255 * Math.pow(v / 255, gamma))
  const { data, info } = await sharp(render).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i++) data[i] = lut[data[i]]
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer()
  return { png, gamma, before, after: await medianLuma(png), target }
}

// ── Página cega A/B ─────────────────────────────────────────────────────────

export interface LuzPair { id: string; caseName: string; input: string; a: string; b: string }
export interface LuzMapEntry { key: string; fixed: 'a' | 'b'; gamma: number }

/** Sorteia o lado da versão corrigida de forma determinística por render. */
export function luzSide(key: string): 'a' | 'b' {
  return parseInt(blindId(`luz:${key}`).slice(-2), 36) % 2 === 0 ? 'a' : 'b'
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export interface AbPageOpts { title: string; header: string; exportName: string; storageKey: string; seed: string }
const LUZ_PAGE: AbPageOpts = { title: 'Bench 3.0 — teste de luz', header: 'Teste de luz — mesmo render, duas exposições. Compare e responda.', exportName: 'luz-labels.json', storageKey: 'bench3-luz-v1', seed: 'luz-v1' }

export function buildLuzHtml(pairs: LuzPair[], o: AbPageOpts = LUZ_PAGE): string {
  const order = shuffleSeeded(pairs, o.seed)
  const cards = order.map((p, n) => `
<section class="pair" data-id="${p.id}">
  <h2>${n + 1}/${order.length} · ${esc(p.caseName)}</h2>
  <div class="row">
    <figure><figcaption>Print original</figcaption><img loading="lazy" src="${esc(p.input)}"></figure>
    <figure><figcaption>A</figcaption><img loading="lazy" src="${esc(p.a)}"></figure>
    <figure><figcaption>B</figcaption><img loading="lazy" src="${esc(p.b)}"></figure>
  </div>
  <div class="ask">
    <span>Qual está melhor?</span>
    <button data-q="pref" data-v="a">A</button><button data-q="pref" data-v="b">B</button><button data-q="pref" data-v="igual">Igual</button>
    <span class="sep">Entregaria A?</span>
    <button data-q="accA" data-v="1">Sim</button><button data-q="accA" data-v="0">Não</button>
    <span class="sep">Entregaria B?</span>
    <button data-q="accB" data-v="1">Sim</button><button data-q="accB" data-v="0">Não</button>
  </div>
</section>`).join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(o.title)}</title>
<style>
body{margin:0;font:15px/1.4 system-ui,sans-serif;background:#111;color:#eee}
header{position:sticky;top:0;z-index:2;background:#1b1b1b;padding:10px 16px;display:flex;gap:16px;align-items:center;border-bottom:1px solid #333}
header b{flex:1}
.pair{padding:16px;border-bottom:1px solid #2a2a2a}
h2{font-size:15px;margin:0 0 8px;color:#aaa;font-weight:500}
.row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
figure{margin:0}figcaption{font-size:13px;color:#999;margin-bottom:4px}
img{width:100%;display:block;border-radius:4px;cursor:zoom-in;background:#222}
.ask{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:10px}
.sep{margin-left:14px}
button{background:#2a2a2a;color:#eee;border:1px solid #444;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit}
button.on{background:#eee;color:#111;border-color:#eee}
#zoom{position:fixed;inset:0;background:#000d;display:none;z-index:3;cursor:zoom-out}
#zoom img{max-width:100%;max-height:100%;margin:auto;position:absolute;inset:0;cursor:zoom-out}
</style></head><body>
<header><b>${esc(o.header)}</b><span id="count"></span><button id="exp">Exportar ${esc(o.exportName)}</button></header>
${cards}
<div id="zoom"><img></div>
<script>
const KEY=${JSON.stringify(o.storageKey)};const st=JSON.parse(localStorage.getItem(KEY)||'{}');
const total=${order.length};
function paint(){document.querySelectorAll('.pair').forEach(s=>{const v=st[s.dataset.id]||{};s.querySelectorAll('button[data-q]').forEach(b=>{const x=v[b.dataset.q];b.classList.toggle('on',typeof x==='boolean'?(x?'1':'0')===b.dataset.v:x===b.dataset.v)})});
const done=Object.values(st).filter(v=>v.pref&&v.accA!=null&&v.accB!=null).length;document.getElementById('count').textContent=done+' de '+total+' completos'}
document.addEventListener('click',e=>{const b=e.target.closest('button[data-q]');if(b){const id=b.closest('.pair').dataset.id;st[id]=st[id]||{};st[id][b.dataset.q]=b.dataset.q==='pref'?b.dataset.v:b.dataset.v==='1';localStorage.setItem(KEY,JSON.stringify(st));paint();return}
const i=e.target.closest('.row img');const z=document.getElementById('zoom');if(i){z.querySelector('img').src=i.src;z.style.display='block'}else if(e.target.closest('#zoom'))z.style.display='none'});
document.getElementById('exp').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,pairs:st},null,1)],{type:'application/json'}));a.download=${JSON.stringify(o.exportName)};a.click()};
paint();
</script></body></html>`
}
