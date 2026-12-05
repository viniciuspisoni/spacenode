// Web Push · validação da inscrição que chega do browser. O endpoint é para
// onde o servidor faz POST: só serviço de push conhecido, em HTTPS.

import { describe, expect, it } from 'vitest'
import { isAllowedPushHost, isPushEndpoint, parsePushSubscription } from '@/lib/push/subscription'
import { browserSubscription } from './fixtures'

describe('endpoint', () => {
  it('aceita os serviços de push dos navegadores atendidos', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/cXyZ:APA91b',                 // Chrome
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAAA',       // Firefox
      'https://web.push.apple.com/QGuQyavXutnMH',                         // Safari Mac/iPhone
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB',          // Edge Windows
    ]) {
      expect(isPushEndpoint(url), url).toBe(true)
    }
  })

  it('recusa o que viraria SSRF ou vazamento', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/x',          // sem TLS
      'https://fcm.googleapis.com:8443/fcm/send/x',    // porta
      'https://user:pw@fcm.googleapis.com/x',          // credencial
      'https://evil.example/fcm.googleapis.com',       // host de terceiro
      'https://fcm.googleapis.com.evil.example/x',     // sufixo falso
      'https://notfcm.googleapis.com/x',               // sem ponto antes do sufixo
      'https://169.254.169.254/latest/meta-data',      // metadados da nuvem
      'https://localhost/x',
      `https://fcm.googleapis.com/${'a'.repeat(2100)}`,
      'fcm.googleapis.com/x', '', 42, null,
    ]) {
      expect(isPushEndpoint(url), String(url).slice(0, 60)).toBe(false)
    }
  })

  it('compara host sem diferenciar maiúsculas', () => {
    expect(isAllowedPushHost('WEB.PUSH.APPLE.COM')).toBe(true)
  })
})

describe('inscrição completa', () => {
  it('aceita o toJSON() de um browser de verdade', () => {
    const sub = browserSubscription()
    const parsed = parsePushSubscription(sub)
    expect(parsed).toEqual({ ok: true, value: { endpoint: sub.endpoint, keys: sub.keys } })
  })

  it('tira padding das chaves (alguns navegadores mandam com =)', () => {
    const sub = browserSubscription()
    const padded = { ...sub, keys: { p256dh: `${sub.keys.p256dh}=`, auth: `${sub.keys.auth}==` } }
    const parsed = parsePushSubscription(padded)
    expect(parsed.ok && parsed.value.keys).toEqual(sub.keys)
  })

  it('recusa chaves com tamanho ou formato errado', () => {
    const sub = browserSubscription()
    const cases: unknown[] = [
      null, 'texto', {},
      { ...sub, keys: undefined },
      { ...sub, keys: { ...sub.keys, p256dh: Buffer.alloc(65, 1).toString('base64url') } }, // não começa com 0x04
      { ...sub, keys: { ...sub.keys, p256dh: Buffer.alloc(33, 4).toString('base64url') } }, // comprimida
      { ...sub, keys: { ...sub.keys, auth: Buffer.alloc(8).toString('base64url') } },
      { ...sub, keys: { ...sub.keys, auth: 'não é base64!' } },
      { ...sub, endpoint: 'https://evil.example/push' },
    ]
    for (const c of cases) expect(parsePushSubscription(c).ok).toBe(false)
  })
})
