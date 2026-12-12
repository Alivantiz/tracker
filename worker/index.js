// Робот «Лепёшек» на Cloudflare:
//  • раз в 12 часов обращается к базе, чтобы бесплатный Supabase не засыпал;
//  • в 20:00 по Алматы (15:00 UTC) присылает напоминания на телефоны;
//  • по воскресеньям сохраняет полную копию данных в KV (хранятся последние 12).
// Секреты: ANON_KEY, ROBOT_KEY, VAPID_PRIVATE (JWK). Хранилище: BACKUPS (KV).
import { buildPushHTTPRequest } from '@pushforge/builder'

const URL_BASE = 'https://mhwuurjbzegxclwwfwep.supabase.co'
const APP_URL = 'https://tracker-red-ten.vercel.app'

function rpc(env, name, body = {}) {
  return fetch(`${URL_BASE}/rest/v1/rpc/${name}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${env.ANON_KEY}`, 'content-type': 'application/json' },
  })
}

async function ping(env) {
  const r = await rpc(env, 'ping')
  return `${r.status} ${await r.text()}`
}

const word = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? b : c

async function remind(env, { test = false } = {}) {
  const r = await rpc(env, 'robot_push_targets', { p_key: env.ROBOT_KEY })
  if (!r.ok) return `targets ${r.status} ${await r.text()}`
  const targets = await r.json()
  const privateJWK = JSON.parse(env.VAPID_PRIVATE)
  let sent = 0, removed = 0, skipped = 0
  for (const t of targets) {
    const parts = []
    if (t.unfilled > 0) parts.push(`Сегодня не внесено: ${t.unfilled} ${word(t.unfilled, 'магазин', 'магазина', 'магазинов')}`)
    if (t.overdue > 0) parts.push(`Долг дольше 3 дней: ${t.overdue} ${word(t.overdue, 'магазин', 'магазина', 'магазинов')}`)
    if (test && !parts.length) parts.push('Проверка: напоминания работают')
    if (!parts.length) { skipped++; continue }
    try {
      const req = await buildPushHTTPRequest({
        privateJWK,
        subscription: { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
        message: { payload: { title: 'Лепёшки', body: parts.join('\n'), url: APP_URL }, adminContact: APP_URL, options: { ttl: 6 * 3600, urgency: 'normal' } },
      })
      const res = await fetch(req.endpoint, { method: 'POST', headers: req.headers, body: req.body })
      if (res.status === 404 || res.status === 410) { await rpc(env, 'robot_push_remove', { p_key: env.ROBOT_KEY, p_endpoint: t.endpoint }); removed++ }
      else if (res.ok) sent++
      else console.log('push fail', res.status, await res.text())
    } catch (e) { console.log('push error', e.message) }
  }
  return `push sent ${sent}, skipped ${skipped}, removed ${removed} of ${targets.length}`
}

async function backup(env) {
  const r = await rpc(env, 'robot_backup', { p_key: env.ROBOT_KEY })
  if (!r.ok) return `backup ${r.status} ${await r.text()}`
  const text = await r.text()
  const key = `backup-${new Date().toISOString().slice(0, 10)}`
  await env.BACKUPS.put(key, text)
  const list = (await env.BACKUPS.list({ prefix: 'backup-' })).keys.map(k => k.name).sort()
  for (const old of list.slice(0, Math.max(0, list.length - 12))) await env.BACKUPS.delete(old)
  return `backup ${key} ${text.length} bytes, kept ${Math.min(list.length, 12)}`
}

export default {
  async scheduled(event, env, ctx) {
    const job = event.cron === '0 15 * * *' ? remind(env) : event.cron === '30 21 * * SUN' ? backup(env) : ping(env)
    ctx.waitUntil(job.then(r => console.log(event.cron, r)))
  },
  async fetch(req, env) {
    const u = new URL(req.url)
    // ручной запуск для проверки — только с ключом робота
    if (u.searchParams.get('key') === env.ROBOT_KEY) {
      if (u.pathname === '/remind') return new Response(await remind(env, { test: u.searchParams.has('test') }))
      if (u.pathname === '/backup') return new Response(await backup(env))
      if (u.pathname === '/latest') {
        const list = (await env.BACKUPS.list({ prefix: 'backup-' })).keys.map(k => k.name).sort()
        return new Response(list.length ? await env.BACKUPS.get(list[list.length - 1]) : '{}', { headers: { 'content-type': 'application/json' } })
      }
    }
    return new Response('lepeshki: ' + await ping(env))
  },
}
