// Напоминания на телефон (Web Push). На iPhone работают, только если приложение добавлено на экран «Домой».
import { supabase } from './supabase'

export const VAPID_PUBLIC = 'BJNtwBMxixSAD2bSDpZCk1ZhseSE7U2LEn8YlLR1xthmX3V7DfdTVxSdADE-jZFcqaziwXaUtOrBppwkRLpym0w'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent)

function keyBytes(b64) {
  const pad = '='.repeat((4 - b64.length % 4) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

export function registerSW() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {})
}

async function reg() {
  return (await navigator.serviceWorker.getRegistration()) || navigator.serviceWorker.register('/sw.js')
}

export async function pushStatus() {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const r = await navigator.serviceWorker.getRegistration()
  const sub = r && await r.pushManager.getSubscription()
  return sub ? 'on' : 'off'
}

export async function enablePush() {
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Уведомления не разрешены. Включи их в настройках телефона для этого приложения.')
  const r = await reg()
  await navigator.serviceWorker.ready
  const sub = (await r.pushManager.getSubscription()) ||
    await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) })
  const j = sub.toJSON()
  await supabase.from('push_subs').delete().eq('endpoint', j.endpoint)
  const { error } = await supabase.from('push_subs').insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth })
  if (error) throw error
}

export async function disablePush() {
  const r = await navigator.serviceWorker.getRegistration()
  const sub = r && await r.pushManager.getSubscription()
  if (sub) {
    await supabase.from('push_subs').delete().eq('endpoint', sub.endpoint)
    await sub.unsubscribe()
  }
}
