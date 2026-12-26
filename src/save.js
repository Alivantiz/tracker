// Очередь сохранений.
// • Правки хранятся в памяти телефона (localStorage): если пропал интернет или iPhone
//   выгрузил приложение — они отправятся при следующем запуске.
// • Отправляются только изменённые поля — правки двух людей в одной строке не затирают друг друга.
// • Ошибка сети → повтор; ошибка прав/данных → правка отбрасывается и показывается сообщение.
import { supabase } from './supabase'

const LS_KEY = 'lepeshki-save-queue'
let pending = load()            // key -> op
let status = 'idle'             // idle | saving | saved | error | denied
let lastError = ''
const listeners = new Set()
let timer = null
let running = false

function load() {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(LS_KEY) || '{}'))) } catch { return new Map() }
}
function persist() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(pending))) } catch { /* переполнено — живём в памяти */ }
}
function setStatus(s) { status = s; listeners.forEach(l => l(s, lastError)) }
export function onSaveStatus(fn) { listeners.add(fn); fn(status, lastError); return () => listeners.delete(fn) }
export function hasPending() { return pending.size > 0 }

// Сетевая ошибка (повторяем) или окончательная (права, проверка данных — не повторяем)
function isNetwork(err) {
  if (!err) return false
  if (err.code && String(err.code).length > 0 && !/^5/.test(String(err.status || ''))) return false
  return true
}

// День по дате: ищем, а если нет — создаём (правки копятся по дате, работает и офлайн)
let dayIds = {}
export function forgetDays() { dayIds = {} }   // после очистки старых дней их номера недействительны
async function dayIdFor(date) {
  if (dayIds[date]) return dayIds[date]
  let r = await supabase.from('days').select('id').eq('date', date).maybeSingle()
  if (r.error) throw r.error
  if (!r.data) {
    const ins = await supabase.from('days').insert({ date, baked: 0 }).select('id').single()
    if (ins.error && ins.error.code !== '23505') throw ins.error
    r = ins.error ? await supabase.from('days').select('id').eq('date', date).maybeSingle() : ins
    if (r.error) throw r.error
  }
  return (dayIds[date] = r.data.id)
}

async function exec(op) {
  if (op.date) op = { ...op, day_id: await dayIdFor(op.date) }
  if (op.kind === 'baked') {
    const r = await supabase.from('days').update({ baked: op.baked }).eq('id', op.day_id)
    if (r.error) throw r.error
    return
  }
  if (op.kind === 'insert' && op.date) op = { ...op, row: { ...op.row, day_id: op.day_id } }
  if (op.kind === 'sale') {
    // 1) обновить только изменённые поля; 2) если строки ещё нет — создать целиком
    const upd = await supabase.from('sales').update(op.fields).eq('day_id', op.day_id).eq('shop_id', op.shop_id).select('id')
    if (upd.error) throw upd.error
    if (upd.data.length) return
    const ins = await supabase.from('sales').insert({ ...op.row, ...op.fields, day_id: op.day_id, shop_id: op.shop_id })
    if (ins.error && ins.error.code === '23505') { // кто-то создал её одновременно — тогда обновим
      const again = await supabase.from('sales').update(op.fields).eq('day_id', op.day_id).eq('shop_id', op.shop_id)
      if (again.error) throw again.error
      return
    }
    if (ins.error) throw ins.error
    return
  }
  if (op.kind === 'update') {
    const r = await supabase.from(op.table).update(op.fields).eq('id', op.id)
    if (r.error) throw r.error
    return
  }
  if (op.kind === 'insert') {
    const r = await supabase.from(op.table).upsert(op.row, { onConflict: 'id', ignoreDuplicates: true })
    if (r.error) throw r.error
    return
  }
  if (op.kind === 'delete') {
    const r = await supabase.from(op.table).delete().eq('id', op.id)
    if (r.error) throw r.error
  }
}

async function flush() {
  if (running) return
  running = true
  clearTimeout(timer)
  setStatus('saving')
  let denied = null
  for (const [key, op] of [...pending]) {
    try {
      await exec(op)
      if (pending.get(key) === op) pending.delete(key)
    } catch (e) {
      console.warn('save failed', key, e)
      if (!isNetwork(e)) { pending.delete(key); denied = e }
    }
  }
  persist()
  running = false
  if (denied) {
    lastError = /42501|row-level|policy/i.test(`${denied.code} ${denied.message}`)
      ? 'Нет прав на это изменение — его отменили'
      : 'Не сохранилось: ' + (denied.message || denied.code)
    setStatus('denied')
    timer = setTimeout(() => setStatus(pending.size ? 'error' : 'idle'), 6000)
    if (pending.size) setTimeout(flush, 4000)
    listeners.forEach(l => l('denied', lastError, true))
    return
  }
  if (pending.size) {
    setStatus('error')
    timer = setTimeout(flush, 4000)
  } else {
    setStatus('saved')
    timer = setTimeout(() => status === 'saved' && setStatus('idle'), 1500)
  }
}

const debounces = {}
function enqueue(key, op, delay) {
  pending.set(key, op)
  persist()
  setStatus('saving')
  clearTimeout(debounces[key])
  debounces[key] = setTimeout(flush, delay)
}

// Изменение строки продажи: поля копятся, пока не отправлены.
// row — полная строка на случай, если её ещё нет в базе.
export function saveSale(date, shop_id, fields, row, delay = 500) {
  const key = `sale_${date}_${shop_id}`
  const prev = pending.get(key)
  enqueue(key, { kind: 'sale', date, shop_id, fields: { ...(prev?.fields || {}), ...fields }, row }, delay)
}
export function saveBaked(date, baked) {
  enqueue(`baked_${date}`, { kind: 'baked', date, baked }, 0)
}
export function saveUpdate(table, id, fields, delay = 500) {
  const key = `upd_${table}_${id}`
  const prev = pending.get(key)
  enqueue(key, { kind: 'update', table, id, fields: { ...(prev?.fields || {}), ...fields } }, delay)
}
// date — если строке нужен day_id (расходы)
export function saveInsert(table, row, date) {
  enqueue(`ins_${table}_${row.id}`, { kind: 'insert', table, row, date }, 0)
}
export function saveDelete(table, id) {
  pending.delete(`upd_${table}_${id}`)
  if (pending.has(`ins_${table}_${id}`)) { pending.delete(`ins_${table}_${id}`); persist(); return }
  enqueue(`del_${table}_${id}`, { kind: 'delete', table, id }, 0)
}
// Несохранённые поля строки продажи — чтобы после перезагрузки показать их поверх данных из базы
export function pendingSaleFields(date, shop_id) {
  return pending.get(`sale_${date}_${shop_id}`)?.fields || null
}
export function pendingBaked(date) {
  const op = pending.get(`baked_${date}`); return op ? op.baked : null
}
export function hasPendingFor(date) {
  for (const op of pending.values()) if (op.date === date) return true
  return false
}
export function pendingExpenseOps(date) {
  const out = { inserts: [], updates: {}, deletes: new Set() }
  for (const op of pending.values()) {
    if (op.table !== 'expenses') continue
    if (op.kind === 'insert' && op.date === date) out.inserts.push(op.row)
    if (op.kind === 'update') out.updates[op.id] = op.fields
    if (op.kind === 'delete') out.deletes.add(op.id)
  }
  return out
}

export function flushNow() { if (pending.size) flush() }
window.addEventListener('online', flushNow)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flushNow() })
if (pending.size) setTimeout(flush, 1500)
