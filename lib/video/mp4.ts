// Remove trilhas de áudio de um MP4 sem reencodar (JS puro, sem ffmpeg).
//
// O Kling 4.0 na fal sempre devolve uma trilha AAC e não tem opção para
// desligá-la; vídeo de arquitetura sai mudo. Tira-se a caixa `trak` cujo
// handler é 'soun' de dentro do `moov`. Os bytes de áudio continuam no `mdat`
// (inofensivos); se o `moov` vem antes do `mdat` (faststart), os offsets de
// chunk das trilhas que ficam são corrigidos pelo tamanho removido.
//
// Falha segura: qualquer estrutura inesperada (MP4 fragmentado, tamanhos de
// 64 bits no moov, offsets inconsistentes) devolve o arquivo original.

interface Box { type: string; start: number; size: number; header: number }

function readBoxes(buf: Buffer, start: number, end: number): Box[] | null {
  const boxes: Box[] = []
  let off = start
  while (off + 8 <= end) {
    let size = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    let header = 8
    if (size === 1) {
      if (off + 16 > end) return null
      const big = buf.readBigUInt64BE(off + 8)
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null
      size = Number(big)
      header = 16
    } else if (size === 0) {
      size = end - off
    }
    if (size < header || off + size > end) return null
    boxes.push({ type, start: off, size, header })
    off += size
  }
  return off === end ? boxes : null
}

function child(buf: Buffer, parent: Box, type: string): Box | null {
  const kids = readBoxes(buf, parent.start + parent.header, parent.start + parent.size)
  return kids?.find(b => b.type === type) ?? null
}

function handlerType(buf: Buffer, trak: Box): string | null {
  const mdia = child(buf, trak, 'mdia')
  const hdlr = mdia && child(buf, mdia, 'hdlr')
  if (!hdlr || hdlr.size < hdlr.header + 12) return null
  return buf.toString('ascii', hdlr.start + hdlr.header + 8, hdlr.start + hdlr.header + 12)
}

function chunkOffsetBox(buf: Buffer, trak: Box): Box | null {
  const mdia = child(buf, trak, 'mdia')
  const minf = mdia && child(buf, mdia, 'minf')
  const stbl = minf && child(buf, minf, 'stbl')
  if (!stbl) return null
  return child(buf, stbl, 'stco') ?? child(buf, stbl, 'co64')
}

export function stripAudioTracks(input: Buffer): Buffer {
  try {
    const top = readBoxes(input, 0, input.length)
    if (!top || top.some(b => b.type === 'moof')) return input
    const moov = top.find(b => b.type === 'moov')
    const firstMdat = top.find(b => b.type === 'mdat')
    if (!moov || !firstMdat || moov.header !== 8) return input

    const kids = readBoxes(input, moov.start + 8, moov.start + moov.size)
    if (!kids) return input
    const audio = kids.filter(b => b.type === 'trak' && handlerType(input, b) === 'soun')
    if (!audio.length) return input
    const kept = kids.filter(b => !audio.includes(b))
    if (!kept.some(b => b.type === 'trak')) return input

    const removed = audio.reduce((n, b) => n + b.size, 0)
    const newMoovSize = moov.size - removed
    const moovBuf = Buffer.alloc(newMoovSize)
    moovBuf.writeUInt32BE(newMoovSize, 0)
    moovBuf.write('moov', 4, 'ascii')
    let w = 8
    const shift = moov.start < firstMdat.start ? removed : 0
    for (const b of kept) {
      const copy = Buffer.from(input.subarray(b.start, b.start + b.size))
      if (shift && b.type === 'trak') {
        const co = chunkOffsetBox(input, b)
        if (!co) return input
        const rel = co.start - b.start + co.header
        const count = copy.readUInt32BE(rel + 4)
        const wide = co.type === 'co64'
        for (let i = 0; i < count; i++) {
          const at = rel + 8 + i * (wide ? 8 : 4)
          if (wide) {
            const v = copy.readBigUInt64BE(at) - BigInt(shift)
            if (v < BigInt(0)) return input
            copy.writeBigUInt64BE(v, at)
          } else {
            const v = copy.readUInt32BE(at) - shift
            if (v < 0) return input
            copy.writeUInt32BE(v, at)
          }
        }
      }
      copy.copy(moovBuf, w)
      w += copy.length
    }

    return Buffer.concat([
      input.subarray(0, moov.start),
      moovBuf,
      input.subarray(moov.start + moov.size),
    ])
  } catch {
    return input
  }
}
