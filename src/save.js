// Очередь сохранений: если интернет пропал, изменения не теряются,
// а повторяются, пока не сохранятся (пока приложение открыто).
const pending = new Map()   // key -> fn
let status = 'idle'         // idle | saving | saved | error
const listeners = new Set()
let timer = null
let running = false

function setStatus(s) { status = s; listeners.forEach(l => l(s)) }
export function onSaveStatus(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn) }
export function hasPending() { return pending.size > 0 }

async function flush() {
  if (running) return
  running = true
  clearTimeout(timer)
  setStatus('saving')
  for (const [key, fn] of [...pending]) {
    try {
      const res = await fn()
      if (res && res.error) throw res.error
      if (pending.get(key) === fn) pending.delete(key)
    } catch (e) {
      console.warn('save failed', key, e)
    }
  }
  running = false
  if (pending.size) {
    setStatus('error')
    timer = setTimeout(flush, 4000)
  } else {
    setStatus('saved')
    timer = setTimeout(() => status === 'saved' && setStatus('idle'), 1500)
  }
}

// key — чтобы несколько быстрых правок одного поля сохранялись один раз
const debounces = {}
export function queueSave(key, fn, delay = 500) {
  pending.set(key, fn)
  setStatus('saving')
  clearTimeout(debounces[key])
  debounces[key] = setTimeout(flush, delay)
}

window.addEventListener('online', () => pending.size && flush())
window.addEventListener('beforeunload', e => { if (pending.size) { e.preventDefault(); e.returnValue = '' } })
