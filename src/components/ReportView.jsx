import { useState } from 'react'
import { supabase, must, fetchAll } from '../supabase'
import { ChevronLeft, ChevronRight, Share, Check } from 'lucide-react'
import { Loading, ErrorBox, useLoad, KV, Stat, Segmented } from '../ui'
import {
  todayStr, dateAdd, localDateStr, daysBetween, normalize, fmtMoney, fmtDate, dateShort, fmtMonthLabel,
  saleValue, salePaid, CATS, CAT_LABEL, CAT_COLOR, expensesByCat,
} from '../utils'

const PERIODS = [
  { value:'day', label:'День' }, { value:'week', label:'Неделя' },
  { value:'month', label:'Месяц' }, { value:'year', label:'Год' },
]

function rangeFor(period, anchor) {
  const d = new Date(anchor + 'T00:00:00')
  if (period === 'day') return [anchor, anchor]
  if (period === 'week') {
    const wd = (d.getDay() + 6) % 7 // понедельник = 0
    const from = dateAdd(anchor, -wd)
    return [from, dateAdd(from, 6)]
  }
  if (period === 'month') {
    return [localDateStr(new Date(d.getFullYear(), d.getMonth(), 1)), localDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0))]
  }
  return [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`]
}
function shiftAnchor(period, anchor, dir) {
  const d = new Date(anchor + 'T00:00:00')
  if (period === 'day') return dateAdd(anchor, dir)
  if (period === 'week') return dateAdd(anchor, 7 * dir)
  if (period === 'month') return localDateStr(new Date(d.getFullYear(), d.getMonth() + dir, 1))
  return localDateStr(new Date(d.getFullYear() + dir, 0, 1))
}
function rangeLabel(period, [from, to]) {
  if (period === 'day') return dateShort(from)
  if (period === 'week') return `${dateShort(from)} – ${dateShort(to)}`
  if (period === 'month') return fmtMonthLabel(from.slice(0, 7))
  return from.slice(0, 4) + ' год'
}
const PREV_LABEL = { day:'чем накануне', week:'чем на прошлой неделе', month:'чем в прошлом месяце', year:'чем в прошлом году' }

async function loadRange(from, to) {
  const [days, payments, uses] = await Promise.all([
    fetchAll(() => supabase.from('days')
      .select('id,date,baked,sales(shop_id,quantity,returns,bonus,price,paid_cash,paid_kaspi),expenses(name,amount,category,stock)')
      .gte('date', from).lte('date', to).order('date')),
    fetchAll(() => supabase.from('payments').select('shop_id,date,amount,method,kind').gte('date', from).lte('date', to)),
    supabase.from('stock_moves').select('date,qty,materials!inner(track,unit)').eq('kind', 'use').eq('materials.track', true)
      .gte('date', from).lte('date', to).then(r => r.error ? [] : r.data),   // до обновления базы склада может не быть
  ])
  return { days, payments, from, to, uses }
}

// ── Покупки «надолго»: растягиваем до следующей такой же покупки ─────
const stockKey = name => normalize(String(name || '').split(' × ')[0]).trim()

async function loadStock() {
  const [buys, all] = await Promise.all([
    fetchAll(() => supabase.from('days').select('date,expenses!inner(name,amount,category,stock)').eq('expenses.stock', true).order('date')),
    fetchAll(() => supabase.from('days').select('date,baked').order('date')),
  ])
  return allocateStock(buys, all, todayStr())
}

// Возвращает { 'YYYY-MM-DD': { cat: сумма } } и пометки, какие покупки посчитаны приблизительно
export function allocateStock(buys, allDays, today) {
  const baked = Object.fromEntries(allDays.map(d => [d.date, Number(d.baked) || 0]))
  const groups = {}
  buys.forEach(d => d.expenses.forEach(e => {
    if (!e.stock || !(Number(e.amount) > 0)) return
    ;(groups[stockKey(e.name)] ||= []).push({ date: d.date, amount: Number(e.amount), cat: e.category || '💸 Расходы', name: e.name })
  }))
  const out = {}, approx = []
  Object.values(groups).forEach(list => {
    list.sort((a, b) => a.date.localeCompare(b.date))
    list.forEach((b, i) => {
      let end
      if (list[i + 1] && list[i + 1].date > b.date) end = dateAdd(list[i + 1].date, -1)
      else {
        const prev = i > 0 ? list[i - 1] : null
        const gap = prev ? Math.max(1, daysBetween(prev.date, b.date)) : 0
        end = gap ? dateAdd(b.date, gap - 1) : today
        if (end < today) end = today                 // ещё не купили снова — значит, ещё хватает
        approx.push(b.name)
      }
      if (end < b.date) end = b.date
      const dates = []
      for (let d = b.date; d <= end; d = dateAdd(d, 1)) dates.push(d)
      const w = dates.map(d => baked[d] || 0), sum = w.reduce((a, x) => a + x, 0)
      dates.forEach((d, j) => {
        const part = sum > 0 ? b.amount * w[j] / sum : b.amount / dates.length
        const m = out[d] ||= {}; m[b.cat] = (m[b.cat] || 0) + part
      })
    })
  })
  return { byDate: out, approx: [...new Set(approx)] }
}

function summarize({ days, payments, from, to, uses = [] }, stock) {
  const t = { grossSum:0, retSum:0, bonusSum:0, saleCash:0, saleKaspi:0, extraCash:0, extraKaspi:0, dailyCosts:0, stockCosts:0, byCatDaily:{}, byCatStock:{}, costPieces:0, noCostPieces:0, noCostDays:[], baked:0, sold:0, returns:0, bonus:0, revenue:0, cash:0, kaspi:0, costs:0, byCat:{}, byShop:{}, byDay:[] }
  CATS.forEach(c => { t.byCat[c] = 0; t.byCatDaily[c] = 0; t.byCatStock[c] = 0 })
  const byDate = {}
  days.forEach(d => {
    let dayRev = 0, dayGiven = 0
    t.baked += d.baked || 0
    d.sales.forEach(s => {
      const v = saleValue(s)
      dayGiven += (s.quantity || 0) + (s.bonus || 0) + (s.returns || 0)
      t.sold += s.quantity || 0; t.returns += s.returns || 0; t.bonus += s.bonus || 0
      t.revenue += v; dayRev += v
      t.cash += Number(s.paid_cash) || 0; t.kaspi += Number(s.paid_kaspi) || 0
      t.saleCash += Number(s.paid_cash) || 0; t.saleKaspi += Number(s.paid_kaspi) || 0
      const pr = Number(s.price) || 0
      t.grossSum += (s.quantity || 0) * pr; t.retSum += (s.returns || 0) * pr; t.bonusSum += (s.bonus || 0) * pr
      const b = t.byShop[s.shop_id] ||= { qty:0, returns:0, bonus:0, revenue:0, paid:0 }
      b.qty += s.quantity || 0; b.returns += s.returns || 0; b.bonus += s.bonus || 0; b.revenue += v; b.paid += salePaid(s)
    })
    // ежедневные расходы; покупки «надолго» сюда не входят — они растянуты ниже
    const cats = expensesByCat((d.expenses || []).filter(e => !(e.stock && stock)))
    const dayCosts = Object.values(cats).reduce((a, b) => a + b, 0)
    Object.entries(cats).forEach(([c, v]) => { t.byCat[c] = (t.byCat[c] || 0) + v; t.byCatDaily[c] = (t.byCatDaily[c] || 0) + v })
    t.costs += dayCosts; t.dailyCosts += dayCosts
    if (dayCosts > 0) t.costPieces += dayGiven
    else if (dayGiven > 0) { t.noCostDays.push(d.date); t.noCostPieces += dayGiven }
    byDate[d.date] = { date: d.date, revenue: dayRev, costs: dayCosts }
  })
  if (stock) {
    Object.entries(stock.byDate).forEach(([date, cats]) => {
      if (!from || date < from || date > to) return
      Object.entries(cats).forEach(([c, v]) => {
        t.byCat[c] = (t.byCat[c] || 0) + v; t.byCatStock[c] = (t.byCatStock[c] || 0) + v
        t.costs += v; t.stockCosts += v
        const x = byDate[date] ||= { date, revenue: 0, costs: 0 }; x.costs += v
      })
    })
  }
  t.byDay = Object.values(byDate).filter(x => x.revenue || x.costs).sort((a, b) => a.date.localeCompare(b.date))
    .map(x => ({ ...x, profit: x.revenue - x.costs }))
  payments.filter(p => p.kind !== 'adjust').forEach(p => {
    if (p.method === 'Каспи') { t.kaspi += Number(p.amount) || 0; t.extraKaspi += Number(p.amount) || 0 }
    else { t.cash += Number(p.amount) || 0; t.extraCash += Number(p.amount) || 0 }
    const b = t.byShop[p.shop_id] ||= { qty:0, returns:0, bonus:0, revenue:0, paid:0 }
    b.paid += Number(p.amount) || 0
  })
  t.received = t.cash + t.kaspi
  t.bags = uses.reduce((a, u) => a + Number(u.qty), 0)
  t.bagUnit = uses[0]?.materials?.unit || 'мешок'
  // лепёшек с мешка — только по дням, когда мешки отмечены
  const bagDays = new Set(uses.map(u => u.date))
  t.bakedOnBagDays = days.filter(d => bagDays.has(d.date)).reduce((a, d) => a + (Number(d.baked) || 0), 0)
  t.profit = t.revenue - t.costs
  t.net = t.sold - t.returns
  t.given = t.sold + t.bonus + t.returns          // выдано с рук: продано + бонус + замена возвратов
  // Себестоимость считаем только по дням, где расходы внесены: иначе пустые дни её занижают.
  // Делим на выданные штуки (с бонусами и заменой возвратов): непроданное тоже ложится в цену.
  // Покупки «надолго» растянуты на все дни — их делим на все выданные штуки.
  t.pieces = t.costPieces || t.given || t.baked
  const allPieces = t.given || t.baked
  const dailyPP = t.pieces > 0 ? t.dailyCosts / t.pieces : 0
  const stockPP = allPieces > 0 ? t.stockCosts / allPieces : 0
  t.cpp = dailyPP + stockPP
  t.catPP = Object.fromEntries(CATS.map(c => [c, (t.pieces ? (t.byCatDaily[c] || 0) / t.pieces : 0) + (allPieces ? (t.byCatStock[c] || 0) / allPieces : 0)]))
  t.missingCosts = t.noCostPieces * dailyPP        // примерно столько ежедневных расходов не внесено
  t.stockApprox = stock?.approx || []
  return t
}

export default function ReportView() {
  const [period, setPeriod] = useState('week')
  const [anchor, setAnchor] = useState(todayStr())
  const range = rangeFor(period, anchor)
  const prevRange = rangeFor(period, shiftAnchor(period, anchor, -1))
  const isCurrent = range[1] >= todayStr()

  const refs = useLoad(async () => {
    const [shops, staff, balances] = await Promise.all([
      must(supabase.from('shops').select('id,name,courier_id,archived').order('sort_order')),
      must(supabase.from('profiles').select('id,name,role').order('created_at')),
      must(supabase.rpc('shop_balances')),
    ])
    return { shops, staff, balances }
  }, [])
  const q = useLoad(async () => {
    const [cur, prev, stock] = await Promise.all([loadRange(...range), loadRange(...prevRange), loadStock().catch(() => null)])
    return { cur: summarize(cur, stock), prev: summarize(prev, stock) }
  }, [range[0], range[1]])

  if (refs.error || q.error) return <ErrorBox error={refs.error || q.error} onRetry={() => { refs.reload(); q.reload() }} />

  return (
    <div className="page">
      <div className="topbar">
        <Segmented options={PERIODS} value={period} onChange={p => { setPeriod(p); setAnchor(todayStr()) }} />
        <div style={{ display:'flex', alignItems:'center', gap:4, marginTop:8 }}>
          <button className="icon-btn" onClick={() => setAnchor(a => shiftAnchor(period, a, -1))} aria-label="Назад"><ChevronLeft size={20} strokeWidth={1.75} /></button>
          <div style={{ flex:1, textAlign:'center', fontSize:16, fontWeight:600 }}>{rangeLabel(period, range)}</div>
          <ShareButton period={period} range={range} data={q.data} />
          <button className="icon-btn" disabled={isCurrent} style={{ opacity: isCurrent ? .3 : 1 }} onClick={() => setAnchor(a => shiftAnchor(period, a, 1))} aria-label="Вперёд"><ChevronRight size={20} strokeWidth={1.75} /></button>
        </div>
      </div>
      {(q.loading || refs.loading || !q.data || !refs.data) ? <Loading /> : (
        <ReportBody period={period} range={range} t={q.data.cur} prev={q.data.prev} refs={refs.data} />
      )}
    </div>
  )
}

function Delta({ cur, prev, period, invert }) {
  if (!prev) return null
  const diff = cur - prev
  const pct = Math.round((diff / Math.abs(prev)) * 100)
  if (!isFinite(pct) || pct === 0) return null
  const good = invert ? diff < 0 : diff > 0
  return <span className={good ? 'pos' : 'neg'} style={{ fontSize:14 }}>{diff > 0 ? '+' : '−'}{Math.abs(pct)}% <span className="muted">{PREV_LABEL[period]}</span></span>
}

function ReportBody({ period, range, t, prev, refs }) {
  const [allShops, setAllShops] = useState(false)
  const [sortBy, setSortBy] = useState('profit')
  const { shops, staff, balances } = refs
  const couriers = staff.filter(p => p.role === 'courier')
  const debtNow = balances.reduce((a, b) => a + Math.max(0, Number(b.debt) || 0), 0)
  const debtChange = t.revenue - t.received
  if (t.revenue === 0 && t.costs === 0 && t.received === 0) return <div className="empty">За этот период записей нет</div>

  const cpp = t.cpp
  const avgPrice = t.net > 0 ? t.revenue / t.net : 0
  // Прибыль магазина = выручка − (продано + бонус + замена возвратов) × себестоимость штуки
  const shopRows = shops.map(s => ({ shop: s, ...(t.byShop[s.id] || { qty:0, returns:0, bonus:0, revenue:0, paid:0 }) }))
    .filter(r => r.qty || r.revenue || r.paid)
    .map(r => ({ ...r, pieces: r.qty + r.bonus + r.returns, profit: r.revenue - (r.qty + r.bonus + r.returns) * cpp }))
    .sort((a, b) => sortBy === 'profit' ? b.profit - a.profit : b.revenue - a.revenue)
  const losers = cpp > 0 ? shopRows.filter(r => r.profit < 0) : []
  const unsold = Math.max(0, t.baked - t.given)
  const groups = [{ id:null, name:'Мои магазины' }, ...couriers].map(g => {
    const ids = shops.filter(s => g.id ? s.courier_id === g.id : !s.courier_id || !couriers.find(c => c.id === s.courier_id)).map(s => s.id)
    const agg = ids.reduce((a, id) => {
      const b = t.byShop[id]; if (b) { a.qty += b.qty - b.returns; a.revenue += b.revenue; a.paid += b.paid }
      const bal = balances.find(x => x.shop_id === id); a.debt += Math.max(0, Number(bal?.debt) || 0)
      return a
    }, { qty:0, revenue:0, paid:0, debt:0 })
    return { ...g, ...agg, count: ids.length }
  }).filter(g => g.count > 0)

  return (
    <>
      <div style={{ padding:'20px 0 8px' }}>
        <div className="muted" style={{ fontSize:14 }}>Прибыль</div>
        <div className={'hero-number ' + (t.profit < 0 ? 'neg' : '')} style={{ marginTop:4 }}>{fmtMoney(t.profit)}</div>
        <div className="muted num" style={{ fontSize:14, marginTop:4 }}>продажи {fmtMoney(t.revenue)} − расходы {fmtMoney(t.costs)}</div>
        <div style={{ marginTop:4 }}><Delta cur={t.profit} prev={prev.profit} period={period} /></div>
      </div>

      {t.noCostDays.length > 0 && (
        <div className="notice" style={{ marginTop:8, display:'block' }}>
          Расходы не внесены за {t.noCostDays.length} {t.noCostDays.length === 1 ? 'день' : t.noCostDays.length < 5 ? 'дня' : 'дней'} с продажами: {t.noCostDays.map(d => dateShort(d)).join(', ')}.
          {t.cpp > 0 && <> Если расходы там были как обычно, настоящая прибыль меньше примерно на <b style={{ fontWeight:600 }}>{fmtMoney(t.missingCosts)}</b> — около {fmtMoney(t.profit - t.missingCosts)}.</>}
        </div>
      )}

      {period !== 'day' && <ProfitChart data={t.byDay} period={period} range={range} />}

      <div className="section-label">Деньги</div>
      <div className="stats">
        <Stat label="Продано на" value={fmtMoney(t.revenue)} />
        <Stat label="Получено всего" value={fmtMoney(t.received)} note={t.extraCash + t.extraKaspi > 0 ? `за продажи периода ${fmtMoney(t.saleCash + t.saleKaspi)} · старые долги ${fmtMoney(t.extraCash + t.extraKaspi)}` : null} />
        <Stat label="Наличными" value={fmtMoney(t.cash)} note={t.received ? `${Math.round(t.cash / t.received * 100)}% денег` : null} />
        <Stat label="Каспи" value={fmtMoney(t.kaspi)} note={t.received ? `${Math.round(t.kaspi / t.received * 100)}% денег` : null} />
        <Stat label={debtChange >= 0 ? 'Ушло в долг' : 'Погашено долгов'} value={fmtMoney(Math.abs(debtChange))} valueClass={debtChange > 0.5 ? 'accent' : ''} />
        <Stat label="Долги сейчас" value={fmtMoney(debtNow)} valueClass={debtNow > 0.5 ? 'accent' : ''} />
      </div>

      <div className="section-label"><span>Расходы</span><span className="num">{fmtMoney(t.costs)}</span></div>
      <div className="card">
        {CATS.map(c => {
          const v = t.byCat[c] || 0
          return (
            <div key={c} style={{ padding:'6px 0' }}>
              <div className="kv" style={{ padding:'0 0 6px' }}><span>{CAT_LABEL[c]}</span><span>{fmtMoney(v)}{t.revenue > 0 && <span className="faint"> · {Math.round(v / t.revenue * 100)}% продаж</span>}</span></div>
              <div className="progress"><div style={{ width: (t.costs ? v / t.costs * 100 : 0) + '%', background: CAT_COLOR[c] }} /></div>
            </div>
          )
        })}
        <div style={{ marginTop:8 }}><Delta cur={t.costs} prev={prev.costs} period={period} invert /></div>
      </div>

      <div className="section-label">Лепёшки</div>
      <div className="stats">
        <Stat label="Испечено" value={`${t.baked} шт`} />
        <Stat label="Продано, без возвратов" value={`${t.net} шт`} note={`на ${fmtMoney(t.revenue)}`} />
        <Stat label="Отдали магазинам" value={`${t.sold} шт`} note={`на ${fmtMoney(t.grossSum)}`} />
        {t.returns > 0 && <Stat label="Возврат" value={`${t.returns} шт`} note={`−${fmtMoney(t.retSum)} · ${t.sold ? Math.round(t.returns / t.sold * 100) : 0}%`} valueClass={t.sold && t.returns / t.sold > 0.1 ? 'neg' : ''} />}
        {t.bonus > 0 && <Stat label="Бонусом" value={`${t.bonus} шт`} note={`бесплатно, по цене ${fmtMoney(t.bonusSum)}`} />}
        {unsold > 0 && t.baked > 0 && <Stat label="Не ушло с рук" value={`${unsold} шт`} />}
        {t.bags > 0 && <Stat label={`Закрыто, ${t.bagUnit}`} value={String(Math.round(t.bags * 10) / 10).replace('.', ',')} note={t.bakedOnBagDays ? `≈ ${Math.round(t.bakedOnBagDays / t.bags)} лепёшек с одного` : null} />}
      </div>

      {cpp > 0 && (
        <>
          <div className="section-label">Одна лепёшка</div>
          <div className="card">
            {CATS.map(c => t.catPP[c] > 0 && <KV key={c} label={CAT_LABEL[c]} value={fmtMoney(t.catPP[c])} />)}
            <KV className="total" label="Себестоимость" value={fmtMoney(cpp)} />
            {avgPrice > 0 && <KV label="Продаём в среднем по" value={fmtMoney(avgPrice)} />}
            {avgPrice > 0 && <KV label="Зарабатываем с проданной" value={`${fmtMoney(avgPrice - cpp)} · ${Math.round((avgPrice - cpp) / avgPrice * 100)}%`} valueClass={avgPrice - cpp < 0 ? 'neg' : 'pos'} />}
            <div className="faint" style={{ fontSize:12, marginTop:8 }}>Расходы делим на выданные магазинам лепёшки (с бонусами и заменой возвратов): {t.pieces} шт{t.noCostDays.length ? ' — только за дни, где расходы внесены' : ''}{t.stockCosts > 0 ? `. Покупки «надолго» (${fmtMoney(t.stockCosts)} за период) растянуты до следующей такой же покупки` : ''}{t.stockApprox.length ? `; по последним (${t.stockApprox.slice(0, 3).join(', ')}) — пока примерно` : ''}</div>
          </div>
        </>
      )}

      {groups.length > 1 && (
        <>
          <div className="section-label">По развозчикам</div>
          {groups.map(g => (
            <div key={g.id || 'own'} className="card">
              <div style={{ display:'flex', justifyContent:'space-between', marginBottom:4 }}>
                <span style={{ fontWeight:600 }}>{g.name}</span><span className="faint" style={{ fontSize:14 }}>{g.count} маг.</span>
              </div>
              <KV label="Продано" value={`${g.qty} шт · ${fmtMoney(g.revenue)}`} />
              <KV label="Собрано денег" value={fmtMoney(g.paid)} />
              <KV label="Долг магазинов сейчас" value={fmtMoney(g.debt)} valueClass={g.debt > 0.5 ? 'accent' : ''} />
            </div>
          ))}
        </>
      )}

      <div className="section-label">
        <span>По магазинам</span>
        {cpp > 0 && <button className="link" style={{ fontSize:13 }} onClick={() => setSortBy(sortBy === 'profit' ? 'revenue' : 'profit')}>
          сортировка: {sortBy === 'profit' ? 'по прибыли' : 'по выручке'}</button>}
      </div>
      {losers.length > 0 && <div className="neg" style={{ fontSize:14, margin:'0 4px 8px' }}>
        В минусе: {losers.map(r => r.shop.name).join(', ')} — много возвратов, бонусов или низкая цена</div>}
      <div className="group">
        <div className="table-row head"><span>Магазин</span><span>шт</span><span>выручка</span><span>{cpp > 0 ? 'прибыль' : 'возвр.'}</span></div>
        {(allShops ? shopRows : shopRows.slice(0, 10)).map(r => (
          <div key={r.shop.id} className="table-row">
            <span>{r.shop.name}{r.qty > 0 && r.returns / r.qty > 0.1 ? <span className="neg" style={{ fontSize:12 }}> · возвр. {Math.round(r.returns / r.qty * 100)}%</span> : ''}</span>
            <span>{r.qty - r.returns}</span>
            <span>{fmtMoney(r.revenue)}</span>
            {cpp > 0
              ? <span className={r.profit < 0 ? 'neg' : ''}>{fmtMoney(r.profit)}</span>
              : <span className="faint">{r.qty ? Math.round(r.returns / r.qty * 100) + '%' : '—'}</span>}
          </div>
        ))}
        {shopRows.length > 10 && <button className="row link" style={{ justifyContent:'center' }} onClick={() => setAllShops(!allShops)}>{allShops ? 'Свернуть' : `Показать все ${shopRows.length}`}</button>}
      </div>
    </>
  )
}

// Прибыль по дням (за год — по месяцам). Пустые дни/месяцы тоже показываем. Нажми на столбик — цифры.
function ProfitChart({ data, period, range }) {
  const [sel, setSel] = useState(null)
  const [from, to] = range
  const last = to > todayStr() ? todayStr() : to
  let points = []
  if (period === 'year') {
    const m = {}
    data.forEach(d => { const k = d.date.slice(0, 7); const x = m[k] ||= { revenue:0, costs:0, profit:0 }; x.revenue += d.revenue; x.costs += d.costs; x.profit += d.profit })
    for (let i = 1; i <= 12; i++) {
      const k = `${from.slice(0, 4)}-${String(i).padStart(2, '0')}`
      if (k > last.slice(0, 7)) break
      points.push({ key: k, label: fmtMonthLabel(k), ...(m[k] || { revenue:0, costs:0, profit:0 }) })
    }
  } else {
    const m = Object.fromEntries(data.map(d => [d.date, d]))
    for (let d = from; d <= last; d = dateAdd(d, 1)) points.push({ key: d, label: dateShort(d), ...(m[d] || { revenue:0, costs:0, profit:0 }) })
  }
  if (points.length < 2) return null
  const max = Math.max(1, ...points.map(p => Math.abs(p.profit)))
  const hasNeg = points.some(p => p.profit < 0)
  const H = 120, zero = hasNeg ? H / 2 : H
  const s = sel != null ? points[sel] : null

  return (
    <div className="card" style={{ marginTop:8 }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', fontSize:13, marginBottom:12, minHeight:36, gap:8 }}>
        <span className="muted">Прибыль {period === 'year' ? 'по месяцам' : 'по дням'}</span>
        {s && (
          <span style={{ textAlign:'right' }}>
            {s.label}: <b className={s.profit < 0 ? 'neg' : ''} style={{ fontWeight:600 }}>{fmtMoney(s.profit)}</b><br />
            <span className="faint">продажи {fmtMoney(s.revenue)}, расходы {fmtMoney(s.costs)}</span>
          </span>
        )}
      </div>
      <div style={{ position:'relative', height:H, display:'flex', gap:2 }}>
        <div style={{ position:'absolute', left:0, right:0, top:zero, borderTop:'1px solid var(--line-2)' }} />
        {points.map((p, i) => {
          const h = p.profit ? Math.max(2, Math.abs(p.profit) / max * (hasNeg ? H / 2 : H)) : 0
          const pos = p.profit >= 0
          return (
            <button key={p.key} onClick={() => setSel(sel === i ? null : i)} aria-label={`${p.label}: ${fmtMoney(p.profit)}`}
              style={{ flex:1, position:'relative', background:'none', border:'none', padding:0 }}>
              <div style={{ position:'absolute', left:'15%', right:'15%', height:h, top: pos ? zero - h : zero,
                borderRadius: pos ? '4px 4px 0 0' : '0 0 4px 4px', background: pos ? 'var(--text-2)' : 'var(--neg)',
                opacity: sel == null || sel === i ? 1 : .35 }} />
            </button>
          )
        })}
      </div>
      <div style={{ display:'flex', justifyContent:'space-between', fontSize:12, marginTop:6 }} className="faint">
        <span>{points[0].label}</span><span>{points[points.length - 1].label}</span>
      </div>
    </div>
  )
}

// Итог периода текстом: отправить в WhatsApp или скопировать
function ShareButton({ period, range, data }) {
  const [done, setDone] = useState(false)
  if (!data) return <span style={{ width:36 }} />
  const t = data.cur
  async function share() {
    const lines = [
      `Лепёшки — ${rangeLabel(period, range)}`,
      `Продажи: ${fmtMoney(t.revenue)} (${t.net} шт)`,
      `Расходы: ${fmtMoney(t.costs)}` + CATS.filter(c => t.byCat[c] > 0).map(c => `\n  ${CAT_LABEL[c]}: ${fmtMoney(t.byCat[c])}`).join(''),
      `Прибыль: ${fmtMoney(t.profit)}`,
      `Получено денег: ${fmtMoney(t.received)} (наличными ${fmtMoney(t.cash)}, Каспи ${fmtMoney(t.kaspi)})`,
      t.baked ? `Испечено: ${t.baked} шт, возвратов: ${t.returns} шт` : null,
      t.cpp ? `Себестоимость лепёшки: ${fmtMoney(t.cpp)}` : null,
    ].filter(Boolean).join('\n')
    try {
      if (navigator.share) await navigator.share({ text: lines })
      else { await navigator.clipboard.writeText(lines); setDone(true); setTimeout(() => setDone(false), 2000) }
    } catch (e) { /* отменил */ }
  }
  return <button className="icon-btn" onClick={share} aria-label="Поделиться итогом" title="Поделиться итогом">{done ? <Check size={18} strokeWidth={1.75} /> : <Share size={18} strokeWidth={1.75} />}</button>
}
