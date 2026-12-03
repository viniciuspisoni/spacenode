// Fatos medidos do modelo 3D (plugin SketchUp) — sanitização única, usada por
// /api/generate (motores clássicos) e /api/render3 (Renderizar 3.0).
//
// Saiu de app/api/generate/route.ts sem mudar uma linha do corpo: o arquivo de
// rota do Next só pode exportar handlers, e o 3.0 precisa da mesma régua.

import type { ModelFacts } from '@/lib/prompts'

// modelFacts vem de cliente (plugin SketchUp): números clampados, strings
// truncadas, chaves whitelistadas — nada além disso chega ao prompt.
export function sanitizeModelFacts(raw: unknown): ModelFacts | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const src = raw as Record<string, unknown>
  const num = (v: unknown, min: number, max: number): number | undefined => {
    const n = typeof v === 'number' ? v : NaN
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined
  }
  const str = (v: unknown, maxLen: number): string | undefined => {
    if (typeof v !== 'string') return undefined
    // Remove TODOS os controles/formatadores (não só \r\n): um NUL em city
    // dentro do config_snapshot jsonb derrubaria o INSERT do histórico.
    const trimmed = v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, maxLen)
    return trimmed || undefined
  }

  const out: ModelFacts = {}
  const cam = src.camera as Record<string, unknown> | undefined
  if (cam && typeof cam === 'object') {
    const camera: NonNullable<ModelFacts['camera']> = {}
    const focal = num(cam.focalLengthMm, 8, 400)
    const fov = num(cam.fovDeg, 5, 140)
    if (focal) camera.focalLengthMm = focal
    if (fov) camera.fovDeg = fov
    if (cam.twoPoint === true) camera.twoPoint = true
    const eye = num(cam.eyeHeightM, 0.2, 12)
    if (eye !== undefined) camera.eyeHeightM = Math.round(eye * 100) / 100
    if (Object.keys(camera).length > 0) out.camera = camera
  }
  const room = src.room as Record<string, unknown> | undefined
  if (room && typeof room === 'object') {
    const r: NonNullable<ModelFacts['room']> = {}
    // Mesmas faixas do plugin (ROOM_CEILING_RANGE_M / ROOM_RAY_RANGE_M): o
    // cliente é quem mede, então o servidor não confia — reclampa.
    const ceiling = num(room.ceilingM, 1.8, 20)
    const width = num(room.widthM, 0.4, 40)
    if (ceiling !== undefined) r.ceilingM = Math.round(ceiling * 100) / 100
    if (width !== undefined) r.widthM = Math.round(width * 100) / 100
    if (Object.keys(r).length > 0) out.room = r
  }
  const mirrors = src.mirrors as Record<string, unknown> | undefined
  if (mirrors && typeof mirrors === 'object') {
    const count = num(mirrors.count, 0, 50)
    if (count !== undefined && count >= 1) {
      const glass = num(mirrors.glass, 0, count)
      out.mirrors = { count: Math.round(count), ...(glass ? { glass: Math.round(glass) } : {}) }
    }
  }
  const sun = src.sun as Record<string, unknown> | undefined
  if (sun && typeof sun === 'object') {
    const s: NonNullable<ModelFacts['sun']> = {}
    const el = num(sun.elevationDeg, -90, 90)
    const az = num(sun.azimuthDeg, 0, 360)
    if (el !== undefined) s.elevationDeg = el
    if (az !== undefined) s.azimuthDeg = az
    const time = str(sun.localTime, 8)
    const date = str(sun.date, 16)
    const city = str(sun.city, 40)
    if (time && /^\d{1,2}:\d{2}$/.test(time)) s.localTime = time
    if (date) s.date = date
    if (city) s.city = city
    if (sun.shadowsVisible === true) s.shadowsVisible = true
    if (s.elevationDeg !== undefined) out.sun = s
  }
  return out.camera || out.sun || out.mirrors || out.room ? out : undefined
}
