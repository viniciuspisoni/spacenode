// Web Push · envio: configuração por env, envio a todos os aparelhos,
// limpeza de inscrições expiradas (404/410) e o formato real que a
// biblioteca web-push monta com as nossas opções. Sem rede: o envio é
// injetado, e o teste do formato usa generateRequestDetails (só cifra).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateRequestDetails } from 'web-push'
import { webPushConfig } from '@/lib/push/config'
import { videoReadyPush } from '@/lib/push/payload'
import {
  PUSH_TTL_SECONDS, deferPushToUser, isGoneStatus, sendPushToUser, type PushSender, type SenderOptions,
} from '@/lib/push/send'
import { browserSubscription, fakeAdmin, vapidKeys, type StoredRow } from './fixtures'

const USER = '7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const OTHER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
const payload = videoReadyPush({ id: '0b9e3f6a-1c2d-4e5f-8a7b-9c0d1e2f3a4b', render_id: null })

const keys = vapidKeys()
const config = { ...keys, subject: 'mailto:suporte@spacenode.app' }

function row(id: string, endpoint: string, userId = USER): StoredRow {
  const sub = browserSubscription(endpoint)
  return { id, user_id: userId, endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth }
}

const httpError = (statusCode: number) => Object.assign(new Error(`HTTP ${statusCode}`), { statusCode })

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('configuração (env)', () => {
  const env = (over: Record<string, string | undefined> = {}) => ({
    WEB_PUSH_ENABLED: '1',
    WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
    WEB_PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
    WEB_PUSH_SUBJECT: 'mailto:suporte@spacenode.app',
    ...over,
  }) as unknown as NodeJS.ProcessEnv

  it('liga só com a flag em 1 e as três variáveis válidas', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(webPushConfig(env())).toEqual(config)
    expect(webPushConfig(env({ WEB_PUSH_SUBJECT: 'https://spacenode.app/contato' }))?.subject).toBe('https://spacenode.app/contato')
    expect(webPushConfig(env({ WEB_PUSH_ENABLED: undefined }))).toBeNull()
    expect(webPushConfig(env({ WEB_PUSH_ENABLED: 'true' }))).toBeNull()
    expect(webPushConfig(env({ WEB_PUSH_VAPID_PRIVATE_KEY: '' }))).toBeNull()
    expect(webPushConfig(env({ WEB_PUSH_VAPID_PUBLIC_KEY: keys.privateKey }))).toBeNull()   // trocadas
    expect(webPushConfig(env({ WEB_PUSH_SUBJECT: 'suporte@spacenode.app' }))).toBeNull()   // sem mailto:
    expect(webPushConfig(env({ WEB_PUSH_SUBJECT: 'http://spacenode.app' }))).toBeNull()
  })

  it('tolera espaço e quebra de linha colados no painel da Vercel', () => {
    expect(webPushConfig(env({ WEB_PUSH_VAPID_PUBLIC_KEY: ` ${keys.publicKey}\n` }))?.publicKey).toBe(keys.publicKey)
  })
})

describe('sendPushToUser', () => {
  it('desligado: não lê o banco nem tenta enviar', async () => {
    const { admin, calls } = fakeAdmin([row('a', 'https://fcm.googleapis.com/fcm/send/a')])
    const sender = vi.fn<PushSender>()
    const result = await sendPushToUser(admin, USER, payload, { config: null, sender })
    expect(result).toEqual({ devices: 0, sent: 0, removed: 0, failed: 0 })
    expect(calls.reads).toHaveLength(0)
    expect(sender).not.toHaveBeenCalled()
  })

  it('manda para todos os aparelhos do usuário, e só dele', async () => {
    const { admin, calls } = fakeAdmin([
      row('a', 'https://fcm.googleapis.com/fcm/send/a'),
      row('b', 'https://web.push.apple.com/b'),
      row('c', 'https://fcm.googleapis.com/fcm/send/c', OTHER),
    ])
    const sender = vi.fn<PushSender>().mockResolvedValue({ statusCode: 201 })
    const result = await sendPushToUser(admin, USER, payload, { config, sender })

    expect(result).toEqual({ devices: 2, sent: 2, removed: 0, failed: 0 })
    expect(calls.reads).toEqual([{ user_id: USER }])
    expect(sender.mock.calls.map(c => c[0].endpoint)).toEqual([
      'https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/b',
    ])
    const [, body, options] = sender.mock.calls[0]
    expect(JSON.parse(body)).toEqual(payload)
    expect(options).toEqual<SenderOptions>({
      vapidDetails: config,
      TTL: PUSH_TTL_SECONDS,
      urgency: 'normal',
      contentEncoding: 'aes128gcm',
      timeout: 10_000,
    })
    expect(calls.deletedIds).toHaveLength(0)
  })

  it('apaga inscrição expirada (404/410) e mantém as que falharam por outro motivo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin, calls } = fakeAdmin([
      row('ok', 'https://fcm.googleapis.com/fcm/send/ok'),
      row('gone', 'https://fcm.googleapis.com/fcm/send/gone'),
      row('missing', 'https://web.push.apple.com/missing'),
      row('busy', 'https://updates.push.services.mozilla.com/wpush/v2/busy'),
      row('net', 'https://wns2-par02p.notify.windows.com/w/?token=net'),
    ])
    const sender = vi.fn<PushSender>(async sub => {
      if (sub.endpoint.endsWith('/gone')) throw httpError(410)
      if (sub.endpoint.endsWith('/missing')) throw httpError(404)
      if (sub.endpoint.endsWith('/busy')) throw httpError(429)
      if (sub.endpoint.endsWith('=net')) throw new Error('socket hang up')
      return { statusCode: 201 }
    })
    const result = await sendPushToUser(admin, USER, payload, { config, sender })

    expect(result).toEqual({ devices: 5, sent: 1, removed: 2, failed: 2 })
    expect(calls.deletedIds).toEqual([['gone', 'missing']])
  })

  it('o log de falha não carrega o endpoint (que funciona como credencial)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin } = fakeAdmin([row('x', 'https://fcm.googleapis.com/fcm/send/SEGREDO')])
    await sendPushToUser(admin, USER, payload, { config, sender: async () => { throw httpError(500) } })
    expect(JSON.stringify(error.mock.calls)).not.toContain('SEGREDO')
    expect(JSON.stringify(error.mock.calls)).toContain('fcm.googleapis.com')
  })

  it('falha ao ler as inscrições não lança', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin } = fakeAdmin([], { readError: { code: '42P01', message: 'relation does not exist' } })
    const sender = vi.fn<PushSender>()
    await expect(sendPushToUser(admin, USER, payload, { config, sender })).resolves.toEqual({
      devices: 0, sent: 0, removed: 0, failed: 0,
    })
    expect(sender).not.toHaveBeenCalled()
  })

  it('isGoneStatus: só 404 e 410', () => {
    expect([404, 410].every(isGoneStatus)).toBe(true)
    expect([400, 401, 403, 413, 429, 500, null].some(isGoneStatus)).toBe(false)
  })
})

describe('deferPushToUser', () => {
  it('com a flag desligada é no-op total', () => {
    vi.stubEnv('WEB_PUSH_ENABLED', '')
    const { admin, calls } = fakeAdmin([row('a', 'https://fcm.googleapis.com/fcm/send/a')])
    deferPushToUser(admin, USER, payload)
    expect(calls.reads).toHaveLength(0)
  })
})

describe('o que vai para o serviço de push (web-push de verdade, sem rede)', () => {
  it('cifra em aes128gcm, assina VAPID e cabe no limite', () => {
    const sub = browserSubscription('https://web.push.apple.com/QGuQyavXutnMH')
    const options: SenderOptions = {
      vapidDetails: config, TTL: PUSH_TTL_SECONDS, urgency: 'normal', contentEncoding: 'aes128gcm', timeout: 10_000,
    }
    const details = generateRequestDetails(sub, JSON.stringify(payload), options)

    expect(details.method).toBe('POST')
    expect(details.endpoint).toBe(sub.endpoint)
    expect(details.headers).toMatchObject({
      TTL: PUSH_TTL_SECONDS,
      Urgency: 'normal',
      'Content-Encoding': 'aes128gcm',
    })
    expect(String(details.headers.Authorization)).toMatch(/^vapid t=.+, k=/)
    // O corpo vai cifrado: nem o título passa em claro pelo serviço de push.
    const body = Buffer.from(details.body as Buffer)
    expect(body.toString('utf8')).not.toContain('vídeo')
    expect(body.length).toBeLessThan(4096)
  })
})
