// Дата в местном времени (раньше бралась по UTC — до 5 утра показывался вчерашний день)
export function localDateStr(d) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return z.toISOString().slice(0, 10)
}
export function todayStr() { return localDateStr(new Date()) }
export function dateAdd(str, days) {
  const d = new Date(str + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return localDateStr(d)
}
export function dateLong(str) {
  return new Date(str + 'T00:00:00').toLocaleDateString('ru-RU', { day:'numeric', month:'long', year:'numeric' })
}
export function dateShort(str) {
  return new Date(str + 'T00:00:00').toLocaleDateString('ru-RU', { day:'numeric', month:'short' })
}
export function dateHeader(str) {
  const t = todayStr()
  const d = new Date(str + 'T00:00:00')
  const dm = d.toLocaleDateString('ru-RU', { day:'numeric', month:'long' })
  if (str === t) return `Сегодня, ${dm}`
  if (str === dateAdd(t, -1)) return `Вчера, ${dm}`
  const wd = d.toLocaleDateString('ru-RU', { weekday:'short' })
  return d.getFullYear() === new Date().getFullYear() ? `${wd}, ${dm}` : d.toLocaleDateString('ru-RU', { day:'numeric', month:'short', year:'numeric' })
}
// Поиск без учёта казахских букв и регистра: «Мөлдір» находится по «молдир»
export function normalize(s) {
  const map = { 'ө':'о','ұ':'у','ү':'у','қ':'к','ң':'н','ғ':'г','һ':'х','і':'и','ә':'а','ё':'е','й':'и' }
  return String(s || '').toLowerCase().replace(/[өұүқңғһіәёй]/g, c => map[c]).trim()
}
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16) })
}
export function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000)
}

// Сумма продажи = (продано − возврат) × цена
export function saleValue(s) {
  return ((Number(s?.quantity) || 0) - (Number(s?.returns) || 0)) * (Number(s?.price) || 0)
}
export function salePaid(s) {
  return (Number(s?.paid_cash) || 0) + (Number(s?.paid_kaspi) || 0)
}
export const CATS = ['📦 Закупы', '💸 Расходы', '👷 Зарплата']   // так хранится в базе
export const CAT_LABEL = { '📦 Закупы':'Закупы', '💸 Расходы':'Расходы', '👷 Зарплата':'Зарплата' }
export const CAT_COLOR = { '📦 Закупы':'#8b8fd6', '💸 Расходы':'#c98b5a', '👷 Зарплата':'#6aa7c8' }
export function expensesByCat(expenses) {
  const out = { '📦 Закупы':0, '💸 Расходы':0, '👷 Зарплата':0 }
  ;(expenses || []).forEach(e => { const c = e.category || '💸 Расходы'; out[c] = (out[c] || 0) + (Number(e.amount) || 0) })
  return out
}

export function fmtDate(d) {
  if (!d) return ''
  const [y, m, day] = d.split('-')
  return `${day}.${m}.${y}`
}

export function fmtMoney(n) {
  const num = Number(n || 0)
  return Math.round(num).toLocaleString('ru-RU') + ' ₸'
}

export function fmtMonthLabel(ym) {
  const MONTHS = ['', 'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
  const [y, m] = ym.split('-')
  return `${MONTHS[parseInt(m)]} ${y}`
}

export function calcDayStats(sales, expenses, purchases, salaries) {
  let sold = 0, returns = 0, bonus = 0, revenue = 0
  let byPayment = { 'Наличка': 0, 'Каспи': 0 }   // фактически получено в этот день

  ;(sales || []).forEach(s => {
    const q = Number(s.quantity) || 0
    const r = Number(s.returns) || 0
    const b = Number(s.bonus) || 0
    const p = Number(s.price) || 0
    const net = q - r
    const sum = net * p
    sold += q
    returns += r
    bonus += b
    revenue += sum
    byPayment['Наличка'] += Number(s.paid_cash) || 0
    byPayment['Каспи']   += Number(s.paid_kaspi) || 0
  })

  const totalExpenses  = (expenses  || []).reduce((a, e) => a + (Number(e.amount) || 0), 0)
  const totalPurchases = (purchases || []).reduce((a, e) => a + (Number(e.amount) || 0), 0)
  const totalSalaries  = (salaries  || []).reduce((a, e) => a + (Number(e.amount) || 0), 0)
  const totalCosts = totalExpenses + totalPurchases + totalSalaries

  const net = sold - returns
  return {
    // штуки
    sold, returns, bonus,
    net,              // чистые продажи = продано − возврат (для выручки)
    given: sold + bonus + returns, // выдано свежих с рук = продано + бонус + возврат (возврат = свежая замена старым; старые списываются)
    revenue,
    byPayment,
    received: byPayment['Наличка'] + byPayment['Каспи'],
    // деньги
    totalExpenses, totalPurchases, totalSalaries, totalCosts,
    profit: revenue - totalCosts
  }
}

// Остаток лепёшек за день = испечено − выдано (не меньше 0).
export function dayRemaining(baked, given) {
  return Math.max(0, (Number(baked) || 0) - (Number(given) || 0))
}
