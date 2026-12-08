import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stripAudioTracks } from '@/lib/video/mp4'
import { assertMp4 } from '@/lib/video/delivery'

function hasFfmpeg(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false }
}

const dir = mkdtempSync(join(tmpdir(), 'mp4-strip-'))

function make(name: string, faststart: boolean): Buffer {
  const out = join(dir, name)
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    ...(faststart ? ['-movflags', '+faststart'] : []),
    out,
  ])
  return readFileSync(out)
}

function streams(buf: Buffer, name: string): string[] {
  const p = join(dir, name)
  writeFileSync(p, buf)
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', p]).toString()
  // Decodifica tudo: offsets errados viram erro aqui.
  const errors = execFileSync('ffmpeg', ['-v', 'error', '-i', p, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString()
  expect(errors.trim()).toBe('')
  return out.trim().split(/\r?\n/)
}

// Os casos chamam o ffmpeg de verdade: ~200 ms sozinhos, mas passam dos 5 s
// padrão do vitest quando a bateria inteira disputa a CPU.
const FFMPEG_TIMEOUT = 60_000

describe.runIf(hasFfmpeg())('remoção de áudio', () => {
  it.each([['moov no fim', false], ['faststart', true]])('%s', (label, faststart) => {
    const src = make(`${label}.mp4`, faststart as boolean)
    expect(streams(src, `${label}-src.mp4`).sort()).toEqual(['audio', 'video'])
    const out = stripAudioTracks(src)
    expect(out).not.toBe(src)
    assertMp4(out)
    expect(streams(out, `${label}-out.mp4`)).toEqual(['video'])
  }, FFMPEG_TIMEOUT)

  it('sem áudio devolve o mesmo buffer', () => {
    const src = stripAudioTracks(make('a.mp4', false))
    expect(stripAudioTracks(src)).toBe(src)
  }, FFMPEG_TIMEOUT)

  it('lixo devolve o mesmo buffer', () => {
    const junk = Buffer.from('not an mp4 at all, just bytes')
    expect(stripAudioTracks(junk)).toBe(junk)
  })
})
