import { useState, useEffect, useRef, useMemo } from 'react'
import { ChevronLeft, ChevronRight, Pencil, Search, X, Plus, Clock, CalendarRange } from 'lucide-react'
import { supabase, must } from '../supabase'
import { useAuth } from '../auth'
import { saveSale, saveBaked, saveInsert, saveUpdate, saveDelete, pendingSaleFields, pendingBaked, pendingExpenseOps, hasPendingFor } from '../save'
import { Loading, ErrorBox, useLoad, Stepper, KV, Stat, Chips, Segmented, Sheet } from '../ui'
import {
  todayStr, dateAdd, dateHeader, dateLong, fmtMoney, fmtDate, calcDayStats, dayRemaining,
  saleValue, salePaid, CATS, CAT_LABEL, expensesByCat, normalize, uuid, daysBetween,
} from '../utils'

const TPL_CAT = { 'Расходы':'💸 Расходы', 'Зарплата':'👷 Зарплата', 'Закупы':'📦 Закупы' }
const filled = s => s && ((s.quantity || 0) > 0 || (s.returns || 0) > 0 || (s.bonus || 0) > 0 || salePaid(s) > 0)
const money = n => fmtMoney(n)

export default function DayView() {
  const { isOwner, profile } = useAuth()
  const [date, setDateRaw] = useState(todayStr())
  const setDate = d => setDateRaw(d > todayStr() ? todayStr() : d)   // в будущее нельзя
  const [tab, setTab] = useState('shops')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [sales, setSales] = useState({})
  const [expenses, setExpenses] = useState([])
  const [baked, setBaked] = useState(0)
  const [bakedSheet, setBakedSheet] = useState(false)
  const [payShop, setPayShop] = useState(null)

  const refs = useLoad(async () => {
    const [shops, staff, materials, templates] = await Promise.all([
      must(supabase.from('shops').select('*').order('sort_order')),
      must(supabase.from('profiles').select('id,name,role').order('created_at')),
      isOwner ? must(supabase.from('materials').select('*').order('sort_order')) : [],
      isOwner ? must(supabase.from('expense_templates').select('*').order('sort_order')) : [],
    ])
    return { shops: shops.filter(s => !s.archived), staff, materials, templates }
  }, [])

  // День только читаем; запись в базе появится при первом изменении (save.js)
  const day = useLoad(async () => {
    const yesterday = dateAdd(date, -1)
    const [d, balances, payments, ySales] = await Promise.all([
      must(supabase.from('days').select('id,baked').eq('date', date).maybeSingle()),
      must(supabase.rpc('shop_balances')),
      must(supabase.from('payments').select('shop_id,amount,method,kind').eq('date', date).neq('kind', 'adjust')),
      date === todayStr()
        ? must(supabase.from('sales').select('shop_id,quantity,returns,bonus,paid_cash,paid_kaspi,days!inner(date)').eq('days.date', yesterday))
        : [],
    ])
    const [salesData, expData] = d ? await Promise.all([
      must(supabase.from('sales').select('*').eq('day_id', d.id)),
      isOwner ? must(supabase.from('expenses').select('*').eq('day_id', d.id).order('created_at')) : [],
    ]) : [[], []]
    return { day: d, salesData, expData, balances, payments, ySales }
  }, [date])

  // применяем загруженное + ещё не отправленные правки с этого телефона
  useEffect(() => {
    if (!day.data) return
    const map = {}
    day.data.salesData.forEach(s => { map[s.shop_id] = s })
    for (const sh of refs.data?.shops || []) {
      const f = pendingSaleFields(date, sh.id)
      if (f) map[sh.id] = { ...(map[sh.id] || defaultRow(sh)), ...f }
    }
    setSales(map)
    const pe = pendingExpenseOps(date)
    setExpenses([...day.data.expData.filter(e => !pe.deletes.has(e.id)).map(e => ({ ...e, ...(pe.updates[e.id] || {}) })), ...pe.inserts])
    const b = pendingBaked(date) ?? (day.data.day?.baked || 0)
    setBaked(b)
    const asked = sessionStorage.getItem('baked-asked-' + date)
    if (isOwner && !b && date === todayStr() && !asked) { sessionStorage.setItem('baked-asked-' + date, '1'); setBakedSheet(true) }
  }, [day.data, refs.data])

  // вернулся в приложение — подтягиваем свежие данные (если нет своих неотправленных правок)
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && !hasPendingFor(date)) day.reload() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [date])

  const loadedSales = useMemo(() => {
    const m = {}; (day.data?.salesData || []).forEach(s => { m[s.shop_id] = s }); return m
  }, [day.data])
  const balances = useMemo(() => {
    const m = {}; (day.data?.balances || []).forEach(b => { m[b.shop_id] = b }); return m
  }, [day.data])

  if (refs.error) return <ErrorBox error={refs.error} onRetry={refs.reload} />
  if (day.error) return <ErrorBox error={day.error} onRetry={day.reload} />
  if (refs.loading || !refs.data || !day.data) return <Loading />

  const { shops, staff, materials, templates } = refs.data
  const isToday = date === todayStr()
  const couriers = staff.filter(p => p.role === 'courier')
  const courierIds = new Set(couriers.map(c => c.id))

  function defaultRow(shop) {
    return { quantity: 0, returns: 0, bonus: 0, price: Number(shop.default_price) || 0, paid_cash: 0, paid_kaspi: 0 }
  }
  function liveDebt(shopId) {
    const base = Number(balances[shopId]?.debt) || 0
    const was = loadedSales[shopId], now = sales[shopId]
    return base - (saleValue(was) - salePaid(was)) + (saleValue(now) - salePaid(now))
  }
  function updateSale(shop, fields) {
    const row = defaultRow(shop)
    setSales(prev => ({ ...prev, [shop.id]: { ...(prev[shop.id] || row), ...fields } }))
    saveSale(date, shop.id, fields, row)
  }
  function setBakedValue(n) {
    setBaked(n); setBakedSheet(false); saveBaked(date, n)
  }
  function addExpense(name, amount, category, stock = false) {
    const row = { id: uuid(), name, amount, category, stock: !!stock, created_at: new Date().toISOString() }
    setExpenses(prev => [...prev, row])
    saveInsert('expenses', row, date)
  }
  function updateExpense(id, fields) {
    setExpenses(prev => prev.map(e => e.id === id ? { ...e, ...fields } : e))
    saveUpdate('expenses', id, fields, 600)
  }
  function removeExpense(id) {
    setExpenses(prev => prev.filter(e => e.id !== id))
    saveDelete('expenses', id)
  }

  // какие магазины показывать
  const myShops = isOwner ? shops : shops.filter(s => s.courier_id === profile.id)
  const ownShops = shops.filter(s => !s.courier_id || !courierIds.has(s.courier_id))
  const todo = myShops.filter(s => !filled(sales[s.id]))
  const withDebt = myShops.filter(s => liveDebt(s.id) > 0.5)
  let visible = myShops
  const lateDebts = myShops.filter(sh => { const b = balances[sh.id]; return b && Number(b.debt) > 0.5 && b.debt_since && daysBetween(b.debt_since, todayStr()) >= 3 })
  if (filter === 'todo') visible = todo
  else if (filter === 'debt') visible = withDebt
  else if (filter === 'mine') visible = ownShops
  else if (filter !== 'all') visible = shops.filter(s => s.courier_id === filter)
  if (search.trim()) visible = visible.filter(s => normalize(s.name).includes(normalize(search)))

  const myIds = new Set(myShops.map(s => s.id))
  const scopeSales = Object.entries(sales).filter(([id]) => isOwner || myIds.has(id)).map(([, s]) => s)
  const stats = calcDayStats(scopeSales, expenses, [], [])
  const dayPays = (day.data.payments || []).filter(p => isOwner || myIds.has(p.shop_id))
  const extraCash = dayPays.filter(p => p.method !== 'Каспи').reduce((a, p) => a + Number(p.amount), 0)
  const extraKaspi = dayPays.filter(p => p.method === 'Каспи').reduce((a, p) => a + Number(p.amount), 0)
  const cash = stats.byPayment['Наличка'] + extraCash
  const kaspi = stats.byPayment['Каспи'] + extraKaspi
  const received = cash + kaspi
  const todayPaid = stats.byPayment['Наличка'] + stats.byPayment['Каспи']   // оплачено за сегодняшние продажи
  const oldPaid = extraCash + extraKaspi                                     // оплаты прошлых долгов
  const sumOf = f => scopeSales.reduce((a, x) => a + (Number(x[f]) || 0) * (Number(x.price) || 0), 0)
  const grossSum = sumOf('quantity'), retSum = sumOf('returns'), bonusSum = sumOf('bonus')
  const doneCount = myShops.length - todo.length
  const remaining = dayRemaining(baked, stats.given)
  const myDebt = myShops.reduce((a, s) => a + Math.max(0, liveDebt(s.id)), 0)

  // напоминание: вчера ничего не внесено
  const ySales = day.data.ySales || []
  const yFilled = sh => ySales.some(s => s.shop_id === sh.id && filled(s))
  const groups = isOwner
    ? [{ id: 'mine', name: 'мои магазины', shops: ownShops }, ...couriers.map(c => ({ id: c.id, name: c.name, shops: shops.filter(s => s.courier_id === c.id) }))]
    : [{ id: 'all', name: 'мои магазины', shops: myShops }]
  const yMissing = isToday ? groups.filter(g => g.shops.length > 0 && !g.shops.some(yFilled)) : []

  const filterOptions = [
    { value:'all', label:'Все', count: myShops.length },
    { value:'todo', label:'Не заполнены', count: todo.length },
    { value:'debt', label:'С долгом', count: withDebt.length },
    ...(isOwner && couriers.length ? [{ value:'mine', label:'Мои', count: ownShops.length }, ...couriers.map(c => ({ value:c.id, label:c.name, count: shops.filter(s => s.courier_id === c.id).length }))] : []),
  ]

  return (
    <div className="page">
      {bakedSheet && <BakedSheet date={date} initial={baked} onSave={setBakedValue} onClose={() => setBakedSheet(false)} />}
      {payShop && <PaySheet shop={payShop} sale={sales[payShop.id]} debt={liveDebt(payShop.id)}
        onSave={f => { updateSale(payShop, f); setPayShop(null) }} onClose={() => setPayShop(null)} />}

      <div className="topbar">
        <div style={{ display:'flex', alignItems:'center', gap:4 }}>
          <button className="icon-btn" onClick={() => setDate(dateAdd(date, -1))} aria-label="Предыдущий день"><ChevronLeft size={20} strokeWidth={1.75} /></button>
          <label style={{ flex:1, position:'relative', textAlign:'center' }}>
            <span style={{ fontSize:16, fontWeight:600 }}>{dateHeader(date)}</span>
            <input type="date" value={date} max={todayStr()} onChange={e => e.target.value && setDate(e.target.value)}
              aria-label="Выбрать дату" style={{ position:'absolute', inset:0, opacity:0, width:'100%' }} />
          </label>
          <button className="icon-btn" onClick={() => setDate(dateAdd(date, 1))} disabled={isToday} style={{ opacity: isToday ? .3 : 1 }} aria-label="Следующий день"><ChevronRight size={20} strokeWidth={1.75} /></button>
        </div>
        {!isToday && <div style={{ textAlign:'center', marginTop:2 }}><button className="link" onClick={() => setDate(todayStr())}>Вернуться к сегодня</button></div>}
        {isOwner && (
          <div style={{ marginTop:10 }}>
            <Segmented value={tab} onChange={t => { setTab(t); window.scrollTo(0, 0) }}
              options={[{ value:'shops', label:`Магазины ${doneCount}/${myShops.length}` }, { value:'expenses', label: expenses.length ? `Расходы · ${expenses.length}` : 'Расходы' }]} />
          </div>
        )}
      </div>

      {tab === 'shops' && (
        <>
          {yMissing.length > 0 && (
            <button className="notice" style={{ marginTop:12 }} onClick={() => { setDate(dateAdd(date, -1)); setFilter(yMissing.length === 1 && yMissing[0].id !== 'all' ? yMissing[0].id : 'all') }}>
              <Clock size={18} strokeWidth={1.5} className="accent" style={{ flexShrink:0 }} />
              <span style={{ flex:1 }}>Вчера ничего не внесено: {yMissing.map(g => g.name).join(', ')}</span>
              <ChevronRight size={18} strokeWidth={1.5} className="faint" />
            </button>
          )}

          {isToday && lateDebts.length > 0 && (
            <button className="notice" style={{ marginTop:12, background:'rgba(229,72,77,0.08)', borderColor:'rgba(229,72,77,0.25)' }} onClick={() => setFilter('debt')}>
              <Clock size={18} strokeWidth={1.5} className="neg" style={{ flexShrink:0 }} />
              <span style={{ flex:1 }}>Долг дольше 3 дней: {lateDebts.slice(0, 3).map(s => s.name).join(', ')}{lateDebts.length > 3 ? ` и ещё ${lateDebts.length - 3}` : ''}</span>
              <ChevronRight size={18} strokeWidth={1.5} className="faint" />
            </button>
          )}

          <div className="stats" style={{ marginTop:12 }}>
            <Stat label="Продано на" value={money(stats.revenue)} />
            <Stat label="Получено" value={money(received)} note={received ? (oldPaid > 0 ? `за сегодня ${money(todayPaid)} · старые долги ${money(oldPaid)}` : `наличными ${money(cash)} · Каспи ${money(kaspi)}`) : null} />
            {isOwner
              ? <>
                  <Stat label="Расходы" value={money(stats.totalCosts)} />
                  <Stat label="Прибыль" value={money(stats.profit)} valueClass={stats.profit < 0 ? 'neg' : ''} />
                </>
              : <Stat label="Долг моих магазинов" value={money(myDebt)} valueClass={myDebt > 0 ? 'accent' : ''} />}
          </div>

          {isOwner && (
            <div className="group" style={{ marginTop:8 }}>
              <button className="row" onClick={() => setBakedSheet(true)}>
                <div className="row-main">
                  <div className="row-title">{baked ? <>Испечено <span className="num">{baked}</span></> : 'Сколько испёк?'}</div>
                  {baked > 0 && <div className="row-sub num">выдано {stats.given} · на руках {remaining}</div>}
                </div>
                <Pencil size={16} strokeWidth={1.5} className="chev" />
              </button>
              {baked > 0 && <div style={{ padding:'0 16px 14px' }}><div className="progress"><div style={{ width: Math.min(100, stats.given / baked * 100) + '%' }} /></div></div>}
            </div>
          )}

          <div style={{ marginTop:16 }}><Chips options={filterOptions} value={filter} onChange={setFilter} /></div>
          {myShops.length > 8 && (
            <div style={{ position:'relative', marginTop:8 }}>
              <Search size={16} strokeWidth={1.5} className="faint" style={{ position:'absolute', left:12, top:14 }} />
              <input className="input" placeholder="Найти магазин" value={search} onChange={e => setSearch(e.target.value)} style={{ paddingLeft:36 }} />
              {search && <button className="icon-btn" onClick={() => setSearch('')} style={{ position:'absolute', right:4, top:4 }} aria-label="Очистить"><X size={16} /></button>}
            </div>
          )}

          {myShops.length === 0 && (
            <div className="empty">{isOwner ? 'Добавь магазины в разделе «Ещё»' : 'За тобой пока не закреплены магазины. Попроси владельца отметить их в настройках.'}</div>
          )}
          {myShops.length > 0 && visible.length === 0 && <div className="empty">{filter === 'todo' ? 'Все магазины заполнены' : 'Ничего не найдено'}</div>}

          {visible.length > 0 && (
            <div className="group" style={{ marginTop:12 }}>
              {visible.map(sh => (
                <ShopEntry key={sh.id} shop={sh} sale={sales[sh.id]} debt={liveDebt(sh.id)}
                  debtSince={balances[sh.id]?.debt_since}
                  courier={isOwner ? couriers.find(c => c.id === sh.courier_id) : null}
                  onChange={f => updateSale(sh, f)} onPay={() => setPayShop(sh)} />
              ))}
            </div>
          )}

          {scopeSales.some(filled) && (
            <>
              <div className="section-label">Итого за день</div>
              <div className="card">
                <KV label={`Отдали ${stats.sold} шт`} value={money(grossSum)} />
                {stats.returns > 0 && <KV label={`Возврат ${stats.returns} шт`} value={'−' + money(retSum)} />}
                <KV label={`Продано ${stats.net} шт на`} value={money(stats.revenue)} className="total" />
                {stats.bonus > 0 && <KV label={`Бонусом ${stats.bonus} шт`} value={<span className="muted">бесплатно, по цене {money(bonusSum)}</span>} />}

                <div className="field-label" style={{ marginTop:14 }}>Деньги за сегодняшние продажи</div>
                <KV label="Наличными" value={money(stats.byPayment['Наличка'])} />
                <KV label="Каспи" value={money(stats.byPayment['Каспи'])} />
                {stats.revenue - todayPaid > 0.5 && <KV label="Не заплатили — в долг" value={money(stats.revenue - todayPaid)} valueClass="accent" />}
                {todayPaid - stats.revenue > 0.5 && <KV label="Заплатили больше — в зачёт" value={money(todayPaid - stats.revenue)} valueClass="pos" />}

                {oldPaid > 0 && <>
                  <div className="field-label" style={{ marginTop:14 }}>Оплаты старых долгов</div>
                  {extraCash > 0 && <KV label="Наличными" value={money(extraCash)} />}
                  {extraKaspi > 0 && <KV label="Каспи" value={money(extraKaspi)} />}
                </>}
                <KV label="Всего денег за день" value={money(received)} className="total" />
                {oldPaid > 0 && <div className="faint" style={{ fontSize:12 }}>наличными {money(cash)} · Каспи {money(kaspi)}</div>}
              </div>
            </>
          )}
        </>
      )}

      {isOwner && tab === 'expenses' && (
        <ExpensesTab expenses={expenses} materials={materials} templates={templates} date={date} onStockChanged={day.reload}
          onAdd={addExpense} onUpdate={updateExpense} onRemove={removeExpense} />
      )}
    </div>
  )
}

function ShopEntry({ shop, sale, debt, debtSince, courier, onChange, onPay }) {
  const s = sale || {}
  const [editPrice, setEditPrice] = useState(false)
  const price = sale ? Number(s.price) : Number(shop.default_price) || 0
  const sum = saleValue({ ...s, price })
  const paid = salePaid(s)
  const isFilled = filled(sale)
  const priceDiffers = sale && Number(s.price) !== Number(shop.default_price)
  const cash = Number(s.paid_cash) || 0, kaspi = Number(s.paid_kaspi) || 0

  return (
    <div className="shop">
      <div className="shop-head">
        <div style={{ minWidth:0 }}>
          <div className="shop-name"><span className={'dot ' + (isFilled ? 'pos' : 'none')} /><span>{shop.name}</span></div>
          {courier && <div className="row-sub" style={{ marginLeft:15 }}>{courier.name}</div>}
        </div>
        {debt > 0.5 && <span className="tag"><span className="dot accent" />долг {fmtMoney(debt)}{debtSince ? ` с ${fmtDate(debtSince).slice(0, 5)}` : ''}</span>}
        {debt < -0.5 && <span className="tag"><span className="dot pos" />переплата {fmtMoney(-debt)}</span>}
      </div>

      <div className="shop-fields">
        <label className="field"><span className="field-label">Продано</span><Stepper label="Продано" value={s.quantity} onChange={v => onChange({ quantity: v })} /></label>
        <label className="field"><span className="field-label">Возврат</span><Stepper label="Возврат" value={s.returns} onChange={v => onChange({ returns: v })} /></label>
        <label className="field"><span className="field-label">Бонус</span><Stepper label="Бонус" value={s.bonus} onChange={v => onChange({ bonus: v })} /></label>
      </div>

      <div className="shop-foot">
        {editPrice ? (
          <span style={{ display:'flex', alignItems:'center', gap:8 }}>
            <span className="muted" style={{ fontSize:14 }}>Цена</span>
            <input className="input" type="number" inputMode="decimal" autoFocus defaultValue={price || ''} style={{ width:96, minHeight:36, padding:'6px 10px' }}
              onBlur={e => { const v = parseFloat(e.target.value); if (v >= 0 && v !== price) onChange({ price: v }); setEditPrice(false) }}
              onKeyDown={e => e.key === 'Enter' && e.target.blur()} />
          </span>
        ) : (
          <button className="link" onClick={() => setEditPrice(true)} style={priceDiffers ? { color:'var(--accent)' } : undefined}>
            по {price} ₸ <Pencil size={13} strokeWidth={1.5} />
          </button>
        )}
        <span className="num" style={{ fontSize:17, fontWeight:600, color: sum ? 'var(--text)' : 'var(--text-3)' }}>{sum ? fmtMoney(sum) : '—'}</span>
      </div>

      <button className={'pay-line' + (!paid && sum > 0 ? ' due' : '')} onClick={onPay}>
        <span>{paid > 0 ? 'Получено' : sum > 0 ? 'Отметить оплату' : debt > 0.5 ? 'Принять оплату долга' : 'Оплата'}</span>
        <span className="num" style={{ color: paid ? 'var(--text)' : undefined }}>
          {paid > 0 ? (cash && kaspi ? `${fmtMoney(cash)} + Каспи ${fmtMoney(kaspi)}` : kaspi ? `${fmtMoney(kaspi)} Каспи` : `${fmtMoney(cash)} наличными`) : ''}
          <ChevronRight size={16} strokeWidth={1.5} style={{ verticalAlign:'-3px', marginLeft:4, color:'var(--text-3)' }} />
        </span>
      </button>
    </div>
  )
}

function PaySheet({ shop, sale, debt, onSave, onClose }) {
  const sum = saleValue(sale)
  const [cash, setCash] = useState(sale?.paid_cash ? String(Number(sale.paid_cash)) : '')
  const [kaspi, setKaspi] = useState(sale?.paid_kaspi ? String(Number(sale.paid_kaspi)) : '')
  const c = Math.max(0, parseFloat(cash) || 0), k = Math.max(0, parseFloat(kaspi) || 0)
  const total = c + k
  const debtBefore = debt + salePaid(sale)      // долг без учёта сегодняшней оплаты
  const oldDebt = debtBefore - sum
  const after = debtBefore - total
  const quick = [
    sum > 0 && { label: 'Всё наличными', c: sum, k: 0 },
    sum > 0 && { label: 'Всё Каспи', c: 0, k: sum },
    oldDebt > 0.5 && { label: `Весь долг ${fmtMoney(debtBefore)}`, c: debtBefore, k: 0 },
  ].filter(Boolean)

  return (
    <Sheet onClose={onClose} title={shop.name}
      subtitle={`Сегодня на ${fmtMoney(sum)}${oldDebt > 0.5 ? ` · до этого долг ${fmtMoney(oldDebt)}` : oldDebt < -0.5 ? ` · до этого переплата ${fmtMoney(-oldDebt)}` : ''}`}
      actions={<div className="btn-row"><button className="btn btn-secondary" onClick={onClose}>Отмена</button>
        <button className="btn btn-primary" onClick={() => onSave({ paid_cash: c, paid_kaspi: k })}>Сохранить</button></div>}>
      {quick.length > 0 && (
        <div style={{ display:'flex', flexWrap:'wrap', gap:6, marginBottom:16 }}>
          {quick.map(q => <button key={q.label} className="chip" onClick={() => { setCash(q.c ? String(Math.round(q.c)) : ''); setKaspi(q.k ? String(Math.round(q.k)) : '') }}>{q.label}</button>)}
        </div>
      )}
      <div className="form-grid cols-2">
        <label className="field"><span className="field-label">Наличными, ₸</span>
          <input className="input big" type="number" inputMode="numeric" min="0" value={cash} placeholder="0" onChange={e => setCash(e.target.value.replace('-', ''))} /></label>
        <label className="field"><span className="field-label">Каспи, ₸</span>
          <input className="input big" type="number" inputMode="numeric" min="0" value={kaspi} placeholder="0" onChange={e => setKaspi(e.target.value.replace('-', ''))} /></label>
      </div>
      <div style={{ marginTop:16 }}>
        <KV label="Получено" value={fmtMoney(total)} />
        <KV label={after >= -0.5 ? 'Останется долг' : 'Переплата'} value={fmtMoney(Math.abs(after))} valueClass={after > 0.5 ? 'accent' : ''} className="total" />
      </div>
    </Sheet>
  )
}

function BakedSheet({ date, initial, onSave, onClose }) {
  const [v, setV] = useState(initial ? String(initial) : '')
  const n = parseInt(v) || 0
  return (
    <Sheet onClose={onClose} title="Сколько испёк?" subtitle={dateLong(date)}
      actions={<div className="btn-row"><button className="btn btn-secondary" onClick={onClose}>Позже</button>
        <button className="btn btn-primary" disabled={n <= 0} onClick={() => onSave(n)}>Сохранить</button></div>}>
      <input className="input big" type="number" inputMode="numeric" value={v} placeholder="0" aria-label="Испечено, шт"
        onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && n > 0 && onSave(n)} style={{ textAlign:'center', fontSize:28 }} />
    </Sheet>
  )
}

function ExpensesTab({ expenses, materials, templates, date, onStockChanged, onAdd, onUpdate, onRemove }) {
  const byCat = expensesByCat(expenses)
  const total = Object.values(byCat).reduce((a, b) => a + b, 0)
  const [adding, setAdding] = useState(false)
  return (
    <>
      {materials.some(m => m.track) && <BagsCard materials={materials.filter(m => m.track)} norms={materials.filter(m => !m.track && Number(m.per_bag) > 0)} date={date} onChanged={onStockChanged} />}
      {templates.length > 0 && (
        <>
          <div className="section-label">Быстро добавить</div>
          <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
            {templates.map(t => (
              <button key={t.id} className="chip" onClick={() => onAdd(t.name, Number(t.amount) || 0, TPL_CAT[t.category] || '💸 Расходы', t.stock)}>
                {t.name}{Number(t.amount) ? <span className="count">{fmtMoney(t.amount)}</span> : null}
              </button>
            ))}
          </div>
        </>
      )}
      {materials.some(m => !m.track) && <MaterialPicker materials={materials.filter(m => !m.track)} onAdd={(m, qty) => onAdd(`${m.name} × ${qty} ${m.unit}`, qty * (Number(m.price_per_unit) || 0), m.category || '💸 Расходы', m.stock)} />}

      {adding
        ? <NewExpense onCancel={() => setAdding(false)} onSave={(n, a, c, st) => { onAdd(n, a, c, st); setAdding(false) }} />
        : <button className="btn btn-secondary btn-block" style={{ marginTop:12 }} onClick={() => setAdding(true)}><Plus size={16} strokeWidth={1.75} />Другой расход</button>}

      {CATS.map(cat => {
        const items = expenses.filter(e => (e.category || '💸 Расходы') === cat)
        if (!items.length) return null
        return (
          <div key={cat}>
            <div className="section-label"><span>{CAT_LABEL[cat]}</span><span className="num">{fmtMoney(byCat[cat])}</span></div>
            <div className="group">
              {items.map(e => e.source === 'stock' ? (
                <div key={e.id} className="row" style={{ gap:8, padding:'12px 14px' }}>
                  <div className="row-main"><div className="row-title">{e.name}</div><div className="row-sub">{e.stock ? 'со склада · надолго — меняется во вкладке «Склад»' : 'со склада — меняется в поле «закрыл» выше'}</div></div>
                  <span className="row-value">{fmtMoney(e.amount)}</span>
                </div>
              ) : (
                <div key={e.id} className="row" style={{ gap:8, padding:'8px 8px 8px 12px' }}>
                  <input className="input" value={e.name || ''} placeholder="Название" onChange={ev => onUpdate(e.id, { name: ev.target.value })} style={{ flex:1.6, background:'none', border:'none', padding:'8px 4px' }} />
                  <input className="input num" type="number" inputMode="decimal" value={e.amount || ''} placeholder="₸"
                    onChange={ev => onUpdate(e.id, { amount: Math.max(0, parseFloat(ev.target.value) || 0) })} style={{ flex:1, textAlign:'right' }} />
                  <button className={'icon-btn ' + (e.stock ? 'accent' : 'faint')} onClick={() => onUpdate(e.id, { stock: !e.stock })}
                    aria-label={e.stock ? 'Надолго: включено' : 'Надолго: выключено'} aria-pressed={!!e.stock} title="Надолго — хватит на несколько дней"><CalendarRange size={18} strokeWidth={1.5} /></button>
                  <button className="icon-btn" onClick={() => confirm('Удалить расход?') && onRemove(e.id)} aria-label="Удалить"><X size={18} strokeWidth={1.5} /></button>
                </div>
              ))}
            </div>
          </div>
        )
      })}
      {expenses.some(e => e.stock) && <div className="faint" style={{ fontSize:13, margin:'8px 4px 0', display:'flex', gap:6, alignItems:'center' }}>
        <CalendarRange size={14} className="accent" /> Надолго — в отчёте растянется до следующей такой же покупки</div>}
      {expenses.length === 0 && <div className="empty">Расходов за этот день нет</div>}
      {expenses.length > 0 && <div className="card" style={{ marginTop:16 }}><KV label="Всего расходов" value={fmtMoney(total)} className="total" /></div>}
    </>
  )
}

function NewExpense({ onSave, onCancel }) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [cat, setCat] = useState('💸 Расходы')
  const [stock, setStock] = useState(false)
  const a = Math.max(0, parseFloat(amount) || 0)
  return (
    <div className="card" style={{ marginTop:12 }}>
      <div className="form-grid">
        <input className="input" placeholder="Что купили или за что платили" value={name} autoFocus onChange={e => setName(e.target.value)} />
        <input className="input big" type="number" inputMode="decimal" placeholder="Сумма, ₸" value={amount} onChange={e => setAmount(e.target.value.replace('-', ''))} />
        <Segmented value={cat} onChange={setCat} options={CATS.map(c => ({ value: c, label: CAT_LABEL[c] }))} />
        <StockToggle value={stock} onChange={setStock} />
        <div className="btn-row">
          <button className="btn btn-secondary" onClick={onCancel}>Отмена</button>
          <button className="btn btn-primary" disabled={!name.trim() || !a} onClick={() => onSave(name.trim(), a, cat, stock)}>Добавить</button>
        </div>
      </div>
    </div>
  )
}

function MaterialPicker({ materials, onAdd }) {
  const [selId, setSelId] = useState('')
  const [qty, setQty] = useState(1)
  const mat = materials.find(m => m.id === selId)
  return (
    <>
      <div className="section-label">Из справочника</div>
      <div className="card">
        <select className="select" value={selId} onChange={e => { setSelId(e.target.value); setQty(1) }} aria-label="Материал">
          <option value="">Выбрать материал</option>
          {materials.map(m => <option key={m.id} value={m.id}>{m.name} — {m.price_per_unit} ₸ за {m.unit}</option>)}
        </select>
        <div style={{ display:'flex', gap:8, marginTop:8 }}>
          <div style={{ width:140 }}><Stepper label="Количество" value={qty} step={0.5} onChange={v => setQty(Math.max(0.5, v))} /></div>
          <button className="btn btn-primary" style={{ flex:1 }} disabled={!mat} onClick={() => { onAdd(mat, qty); setSelId(''); setQty(1) }}>
            {mat ? `Добавить ${fmtMoney(qty * mat.price_per_unit)}` : 'Добавить'}
          </button>
        </div>
      </div>
    </>
  )
}

// Переключатель «Надолго»: покупка на несколько дней (дрожжи, масло, аренда)
export function StockToggle({ value, onChange }) {
  return (
    <label className="row" style={{ padding:'4px 0', minHeight:0, cursor:'pointer', gap:12 }}>
      <span className="row-main">
        <span className="row-title" style={{ display:'flex', gap:8, alignItems:'center' }}><CalendarRange size={16} className={value ? 'accent' : 'muted'} /> Надолго</span>
        <span className="row-sub" style={{ display:'block' }}>Хватит на несколько дней: в отчёте растянется до следующей такой же покупки</span>
      </span>
      <input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} style={{ width:22, height:22, accentColor:'var(--accent)' }} />
    </label>
  )
}

// «Закрыл мешков»: расход муки за день ставится сам по средней цене прихода
function BagsCard({ materials, norms = [], date, onChanged }) {
  const q = useLoad(async () => {
    const [moves, summary] = await Promise.all([
      must(supabase.from('stock_moves').select('id,material_id,qty').eq('date', date).eq('kind', 'use')),
      must(supabase.rpc('stock_summary')),
    ])
    return { moves, summary }
  }, [date])
  const [vals, setVals] = useState({})
  const [state, setState] = useState('')
  const timers = useRef({})
  useEffect(() => { setVals({}); setState('') }, [date])
  if (q.error) return <div className="notice" style={{ marginTop:12, display:'block' }}>Склад не загрузился. <button className="link" onClick={q.reload}>Повторить</button></div>
  if (!q.data) return null
  const cur = id => vals[id] ?? Number(q.data.moves.find(m => m.material_id === id)?.qty || 0)
  const left = id => Number(q.data.summary.find(x => x.material_id === id)?.on_hand || 0)

  function change(m, v) {
    const n = Math.max(0, Math.round(v * 100) / 100)
    setVals(prev => ({ ...prev, [m.id]: n }))
    clearTimeout(timers.current[m.id])
    timers.current[m.id] = setTimeout(async () => {
      setState('Сохраняю…')
      const { data: ex, error: e1 } = await supabase.from('stock_moves').select('id').eq('date', date).eq('kind', 'use').eq('material_id', m.id).maybeSingle()
      let error = e1
      if (!error) {
        if (n <= 0 && ex) ({ error } = await supabase.from('stock_moves').delete().eq('id', ex.id))
        else if (n > 0 && ex) ({ error } = await supabase.from('stock_moves').update({ qty: n }).eq('id', ex.id))
        else if (n > 0) ({ error } = await supabase.from('stock_moves').insert({ material_id: m.id, date, kind: 'use', qty: n }))
      }
      setState(error ? 'Не сохранилось: ' + error.message : '')
      if (!error) { q.reload(); onChanged?.() }
    }, 900)
  }
  return (
    <>
      <div className="section-label">Склад</div>
      <div className="card">
        {materials.map(m => {
          const was = Number(q.data.moves.find(x => x.material_id === m.id)?.qty || 0)
          const after = left(m.id) - (cur(m.id) - was)
          return (
            <div key={m.id} style={{ display:'flex', alignItems:'center', gap:12, marginBottom:8 }}>
              <div style={{ flex:1 }}>
                <div style={{ fontWeight:500 }}>{m.name}: закрыл</div>
                <div className={'row-sub ' + (after < 0 ? 'neg' : '')}>на складе останется {Math.round(after * 100) / 100} {m.unit}</div>
              </div>
              <div style={{ width:150 }}><Stepper value={cur(m.id)} step={0.5} label={`${m.name}, закрыл`} onChange={v => change(m, v)} /></div>
            </div>
          )
        })}
        <div className="faint" style={{ fontSize:12 }}>{state || `Сами поставятся: мука по средней цене прихода${norms.map(n => `, ${n.name} ${fmtMoney(Number(n.per_bag) * Number(n.price_per_unit))} за мешок`).join('')}`}</div>
      </div>
    </>
  )
}
