import type { Revision } from '@/lib/nodi/revisions/model'

/** Build an isolated document so the browser's PDF includes only this project. */
export async function printRevision(views: Revision[], people: Record<string, string>) {
  const win = window.open('', '_blank')
  if (!win) throw new Error('Permita a janela da ficha para exportar o PDF.')
  win.opener = null
  const doc = win.document
  const root = views.find(v => !v.proof_id)
  doc.title = 'Revisão – ' + (root?.label ?? 'Projeto')
  doc.documentElement.lang = 'pt-BR'
  const style = doc.createElement('style')
  style.textContent = '@page{size:A4 landscape;margin:14mm}body{font:14px system-ui;color:#171717} section{break-inside:avoid;margin:8mm 0;border-top:1px solid #aaa}figure{margin:0;flex:1;min-width:0}img{width:100%;height:90mm;object-fit:contain} .images{display:flex;gap:5mm}'
  doc.head.append(style)
  const add = (parent: HTMLElement, tag: string, text: string) => { const el = doc.createElement(tag); el.textContent = text; parent.append(el); return el }
  add(doc.body, 'h1', doc.title)
  add(doc.body, 'p', root?.brief ?? '')
  const loaded: Promise<void>[] = []
  for (const v of views) {
    const section = doc.createElement('section'); doc.body.append(section)
    add(section, 'h2', v.label + ' · v' + v.version)
    const status = { approved: 'Aprovada internamente', review: 'A conferir', failed: 'Falha', running: 'Em execução', draft: 'Rascunho', returned: 'Devolvida' }
    add(section, 'p', status[v.status] + (v.decision_at ? ' · ' + (people[v.approved_by ?? ''] ?? 'Equipe') + ' · ' + new Date(v.decision_at).toLocaleString('pt-BR') : ''))
    add(section, 'p', 'Alterar · ' + v.change_text)
    add(section, 'p', 'Preservar · ' + v.preserve_text)
    const pair = doc.createElement('div'); pair.className = 'images'; section.append(pair)
    for (const [label, url] of [['Antes', v.source_url], ['Depois', v.result_url]]) {
      if (!url) continue
      const figure = doc.createElement('figure'); pair.append(figure)
      const img = doc.createElement('img'); img.alt = label ?? ''; figure.append(img); img.src = url
      loaded.push(img.decode()); add(figure, 'figcaption', label ?? '')
    }
    add(section, 'p', v.report ?? '')
  }
  try { await Promise.all(loaded); win.focus(); win.print() }
  catch { win.close(); throw new Error('Uma imagem não carregou. Atualize a revisão para exportar.') }
}
