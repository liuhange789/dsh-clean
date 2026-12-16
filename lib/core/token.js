import { createHash, randomBytes } from 'node:crypto'

/** Stable short id for a scan group. */
export function groupId(prefix, value) {
  return `${prefix}-${createHash('sha1').update(String(value)).digest('hex').slice(0, 8)}`
}

/** One-time confirm token bound to the selected ids. */
export function confirmToken(ids, secret, ttlMs = 10 * 60 * 1000, now = Date.now()) {
  const payload = `${[...ids].sort().join('|')}@${now + ttlMs}`
  const digest = createHash('sha256').update(`${secret}:${payload}`).digest('hex').slice(0, 16)
  return { token: `${Buffer.from(payload).toString('base64url')}.${digest.slice(0, 12)}`, expiresAt: now + ttlMs }
}

/** Verify a token against the ids actually requested. */
export function verifyToken(token, ids, secret, now = Date.now()) {
  const [encoded, mac] = String(token ?? '').split('.')
  if (!encoded || !mac) return { ok: false, reason: 'malformed token' }
  let payload
  try {
    payload = Buffer.from(encoded, 'base64url').toString('utf8')
  } catch {
    return { ok: false, reason: 'malformed token' }
  }
  const [joined, expiry] = payload.split('@')
  const expected = createHash('sha256').update(`${secret}:${payload}`).digest('hex').slice(0, 12)
  if (expected !== mac) return { ok: false, reason: 'token does not match this selection' }
  const selected = [...ids].sort().join('|')
  if (joined !== selected) return { ok: false, reason: 'selection changed since scan; run scan again' }
  if (Number(expiry) < now) return { ok: false, reason: 'token expired; run scan again' }
  return { ok: true, expiresAt: Number(expiry) }
}

/** New restore id (sortable, unique). */
export function newRestoreId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  return `${stamp}-${randomBytes(3).toString('hex')}`
}

/** Risk ordering used by the renderer. */
export const RISK_RANK = { safe: 0, careful: 1, keep: 2 }
