// Página local de avaliação cega da Planta 3.0. Gera data/labels.html, que
// abre direto do disco: a planta original e as três saídas lado a lado, em
// ordem embaralhada por planta, com letras (A/B/C) no lugar dos motores. Os
// arquivos de imagem também têm nome cego (blindId), e nem score do portão,
// nem latência, nem custo aparecem — nada que denuncie o motor.
//
// Por saída: geometria OK/alterada (com o que mudou), circulação OK/alterada,
// acabamento 1–5 (só conta se as duas estiverem OK) e nota. "Sobrepor" põe a
// original por cima da saída com opacidade ajustável, para conferir parede
// por parede. Os rótulos ficam no localStorage; "Exportar" baixa o
// labels.json, que vai para tests/planta3/bench/data/labels.json.

import { blindId, shuffleSeeded } from '../../bench3/labels-page'
import { CIRCULATION_REASONS, GEOMETRY_REASONS } from './logic'

export interface BlindOutput { key: string; png: string | null }
export interface BlindPlan { name: string; input: string; outputs: BlindOutput[] }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

const REASON_LABEL: Record<string, string> = {
  parede: 'parede', porta: 'porta / abertura', janela: 'janela', escada: 'escada', comodo: 'cômodo', proporcao: 'proporção / enquadramento',
  porta_bloqueada: 'porta bloqueada', corredor_obstruido: 'corredor obstruído', escada_obstruida: 'escada obstruída',
}

export function buildPlanta3LabelsHtml(plans: BlindPlan[]): string {
  const blocks = plans.map((p, pi) => {
    const outs = shuffleSeeded(p.outputs, `planta3:${p.name}`).map((o, i) => {
      const id = blindId(o.key)
      const letter = String.fromCharCode(65 + i)
      if (!o.png) {
        return `
      <div class="out failed" data-key="${esc(id)}">
        <div class="tag">Saída ${letter}</div>
        <div class="empty">Não gerou imagem — conta como reprovada.</div>
      </div>`
      }
      return `
      <div class="out" data-key="${esc(id)}">
        <div class="tag">Saída ${letter}</div>
        <div class="stack">
          <img loading="lazy" class="res" src="${esc(o.png)}" alt="saída ${letter}">
          <img loading="lazy" class="ovl" src="${esc(p.input)}" alt="" aria-hidden="true">
        </div>
        <label class="slider">Sobrepor original <input type="range" min="0" max="100" value="0"></label>
        <fieldset data-axis="geometry"><legend>Geometria</legend>
          <label><input type="radio" name="g-${esc(id)}" value="ok"> igual à original</label>
          <label><input type="radio" name="g-${esc(id)}" value="fail"> alterada</label>
          <div class="reasons">${GEOMETRY_REASONS.map(r => `<label><input type="checkbox" value="${r}">${REASON_LABEL[r]}</label>`).join('')}</div>
        </fieldset>
        <fieldset data-axis="circulation"><legend>Circulação</legend>
          <label><input type="radio" name="c-${esc(id)}" value="ok"> preservada</label>
          <label><input type="radio" name="c-${esc(id)}" value="fail"> alterada</label>
          <div class="reasons">${CIRCULATION_REASONS.map(r => `<label><input type="checkbox" value="${r}">${REASON_LABEL[r]}</label>`).join('')}</div>
        </fieldset>
        <fieldset class="finish"><legend>Acabamento (só se aprovada)</legend>
          ${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="f-${esc(id)}" value="${n}"> ${n}</label>`).join('')}
        </fieldset>
        <input class="note" placeholder="nota (opcional)">
      </div>`
    }).join('')
    return `
    <section class="plan" id="p${pi + 1}">
      <h2>Planta ${pi + 1}</h2>
      <div class="grid">
        <div class="orig"><div class="tag">Original</div><img loading="lazy" src="${esc(p.input)}" alt="original"></div>${outs}
      </div>
    </section>`
  }).join('')

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Planta 3.0 — avaliação cega</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; --bg:#111; --fg:#eee; --muted:#999; --card:#1c1c1c; --ok:#2f7d4f; --bad:#8a3434; --line:#8884; }
  @media (prefers-color-scheme: light) { :root { --bg:#f5f5f3; --fg:#111; --muted:#666; --card:#fff; } }
  body { margin:0; font:14px/1.45 system-ui, sans-serif; background:var(--bg); color:var(--fg); }
  header { position:sticky; top:0; z-index:2; display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; padding:10px 16px; background:var(--card); border-bottom:1px solid var(--line); }
  header .count { margin-left:auto; color:var(--muted); }
  .rule { padding:8px 16px; color:var(--muted); }
  button { font:inherit; padding:6px 12px; border-radius:8px; border:1px solid #8886; background:transparent; color:inherit; cursor:pointer; }
  .plan { padding:16px; border-bottom:1px solid var(--line); }
  .grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:12px; }
  .out, .orig { background:var(--card); padding:8px; border-radius:12px; border:2px solid transparent; min-width:0; }
  .out.approved { border-color:var(--ok); } .out.rejected, .out.failed { border-color:var(--bad); }
  .tag { color:var(--muted); font-size:12px; margin-bottom:4px; }
  .orig img, .stack img { width:100%; display:block; border-radius:8px; }
  .orig img, .res { cursor:zoom-in; }
  .stack { position:relative; }
  .stack .ovl { position:absolute; inset:0; height:100%; object-fit:fill; opacity:0; mix-blend-mode:multiply; pointer-events:none; }
  .slider { display:flex; gap:8px; align-items:center; font-size:12px; color:var(--muted); margin:6px 0; }
  .slider input { flex:1; }
  fieldset { border:1px solid var(--line); border-radius:8px; margin:6px 0; padding:4px 8px; }
  legend { font-size:12px; color:var(--muted); }
  fieldset > label { margin-right:10px; }
  .reasons { display:none; flex-wrap:wrap; gap:2px 10px; font-size:12px; color:var(--muted); margin-top:4px; }
  fieldset.fail .reasons { display:flex; }
  .finish.off { opacity:.4; pointer-events:none; }
  .note { width:100%; margin-top:4px; box-sizing:border-box; padding:4px 6px; border-radius:6px; border:1px solid #8885; background:transparent; color:inherit; }
  .empty { padding:40px 8px; text-align:center; color:var(--muted); }
  dialog { padding:0; border:0; background:transparent; } dialog img { max-width:96vw; max-height:94vh; }
</style></head><body>
<header><strong>Planta Humanizada 3.0 — avaliação cega</strong>
<span class="count" id="count"></span><button id="export">Exportar labels.json</button></header>
<p class="rule">Geometria ou circulação alterada reprova a saída. Geometria: paredes, portas (posição, largura e sentido de abertura), janelas, escadas, cômodos e proporção/enquadramento iguais à original. Circulação: portas, corredores e escadas livres. Acabamento só conta nas aprovadas.</p>
${blocks}
<dialog id="zoom"><img alt="zoom"></dialog>
<script>
const KEY = 'planta3-labels-v1';
let state;
try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { state = null; }
if (!state || state.version !== 1) state = { version: 1, outputs: {} };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} count(); };
function complete(v) { return v && v.geometry && v.circulation && (!(v.geometry === 'ok' && v.circulation === 'ok') || v.finish); }
function count() {
  const total = document.querySelectorAll('.out:not(.failed)').length;
  const done = [...document.querySelectorAll('.out:not(.failed)')].filter(el => complete(state.outputs[el.dataset.key])).length;
  document.getElementById('count').textContent = done + ' de ' + total + ' saídas avaliadas';
}
document.querySelectorAll('.out:not(.failed)').forEach(el => {
  const k = el.dataset.key;
  const get = () => state.outputs[k] || (state.outputs[k] = { geometry: null, geometryReasons: [], circulation: null, circulationReasons: [], finish: null, note: '' });
  const paint = () => {
    const v = state.outputs[k];
    const ok = v && v.geometry === 'ok' && v.circulation === 'ok';
    const bad = v && (v.geometry === 'fail' || v.circulation === 'fail');
    el.classList.toggle('approved', !!ok); el.classList.toggle('rejected', !!bad);
    el.querySelector('.finish').classList.toggle('off', !ok);
    el.querySelectorAll('fieldset[data-axis]').forEach(fs => fs.classList.toggle('fail', !!v && v[fs.dataset.axis] === 'fail'));
  };
  const v0 = state.outputs[k];
  if (v0) {
    el.querySelectorAll('fieldset[data-axis]').forEach(fs => {
      const axis = fs.dataset.axis;
      fs.querySelectorAll('input[type=radio]').forEach(i => i.checked = v0[axis] === i.value);
      fs.querySelectorAll('.reasons input').forEach(i => i.checked = (v0[axis + 'Reasons'] || []).includes(i.value));
    });
    el.querySelectorAll('.finish input').forEach(i => i.checked = String(v0.finish) === i.value);
    el.querySelector('.note').value = v0.note || '';
  }
  paint();
  el.querySelectorAll('fieldset[data-axis]').forEach(fs => {
    const axis = fs.dataset.axis;
    fs.querySelectorAll('input[type=radio]').forEach(i => i.onchange = () => {
      const v = get(); v[axis] = i.value;
      if (i.value === 'ok') { v[axis + 'Reasons'] = []; fs.querySelectorAll('.reasons input').forEach(c => c.checked = false); }
      if (!(v.geometry === 'ok' && v.circulation === 'ok')) { v.finish = null; el.querySelectorAll('.finish input').forEach(c => c.checked = false); }
      paint(); save();
    });
    fs.querySelectorAll('.reasons input').forEach(i => i.onchange = () => {
      const v = get(); v[axis + 'Reasons'] = [...fs.querySelectorAll('.reasons input:checked')].map(x => x.value); save();
    });
  });
  el.querySelectorAll('.finish input').forEach(i => i.onchange = () => { get().finish = Number(i.value); save(); });
  el.querySelector('.note').oninput = e => { get().note = e.target.value; save(); };
  const ovl = el.querySelector('.ovl');
  el.querySelector('.slider input').oninput = e => { ovl.style.opacity = String(Number(e.target.value) / 100); };
});
const zoom = document.getElementById('zoom');
document.querySelectorAll('.orig img, .res').forEach(img => img.onclick = () => { zoom.querySelector('img').src = img.src; zoom.showModal(); });
zoom.onclick = () => zoom.close();
document.getElementById('export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  a.download = 'labels.json';
  a.click();
};
count();
</script></body></html>
`
}
