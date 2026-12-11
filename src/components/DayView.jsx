import { useState, useEffect, useRef, useMemo } from 'react'
import { supabase, must } from '../supabase'
import { useAuth } from '../auth'
import { queueSave } from '../save'
import { Loading, ErrorBox, useLoad, Stepper, Row, Chips, Modal } from '../ui'
import {
  todayStr, dateAdd, dateLong, fmtMoney, fmtDate, calcDayStats, dayRemaining,
  saleValue, salePaid, CATS, CAT_COLOR, expensesByCat,
} from '../utils'

const TPL_CAT = { 'Расходы':'💸 Расходы', 'Зарплата':'👷 Зарплата', 'Закупы':'📦 Закупы' }

async function getOrCreateDay(date) {
  let day = await must(supabase.from('days').select('id,baked').eq('date', date).maybeSingle())
  if (day) return day
  const { data, error } = await supabase.from('days').insert({ date, baked: 0 }).select('id,baked').single()
  if (!error) return data
  // день мог только что создать другой человек
  day = await must(supabase.from('days').select('id,baked').eq('date', date).maybeSingle())
  if (!day) throw error
  return day
}

const filled = s => s && ((s.quantity || 0) > 0 || (s.returns || 0) > 0 || (s.bonus || 0) > 0 || salePaid(s) > 0)

export default function DayView() {
  const { isOwner, profile } = useAuth()
  const [date, setDate] = useState(todayStr())
  const [tab, setTab] = useState('shops')
  const [filter, setFilter] = useState(isOwner ? 'all' : 'mine')
  const [search, setSearch] = useState('')
  const [sales, setSales] = useState({})
  const salesRef = useRef({})
  const [expenses, setExpenses] = useState([])
  const [baked, setBaked] = useState(0)
  const [bakedModal, setBakedModal] = useState(false)
  const [payShop, setPayShop] = useState(null)

  // справочники — один раз
  const refs = useLoad(async () => {
    const [shops, staff, materials, templates] = await Promise.all([
      must(supabase.from('shops').select('*').order('sort_order')),
      must(supabase.from('profiles').select('id,name,role').order('created_at')),
      isOwner ? must(supabase.from('materials').select('*').order('sort_order')) : [],
      isOwner ? must(supabase.from('expense_templates').select('*').order('sort_order')) : [],
    ])
    return { shops, staff, materials, templates }
  }, [])

  // данные дня
  const day = useLoad(async () => {
    const d = await getOrCreateDay(date)
    const yesterday = dateAdd(date, -1)
    const [salesData, expData, balances, ySales] = await Promise.all([
      must(supabase.from('sales').select('*').eq('day_id', d.id)),
      isOwner ? must(supabase.from('expenses').select('*').eq('day_id', d.id).order('created_at')) : [],
      must(supabase.rpc('shop_balances')),
      date === todayStr()
        ? must(supabase.from('sales').select('shop_id,quantity,returns,bonus,paid_cash,paid_kaspi,days!inner(date)').eq('days.date', yesterday))
        : [],
    ])
    return { day: d, salesData, expData, balances, ySales }
  }, [date])

  useEffect(() => {
    if (!day.data) return
    const map = {}
    day.data.salesData.forEach(s => { map[s.shop_id] = s })
    salesRef.current = map
    setSales(map)
    setExpenses(day.data.expData)
    setBaked(day.data.day.baked || 0)
    if (isOwner && !day.data.day.baked && date === todayStr()) setBakedModal(true)
  }, [day.data])

  // снимок на момент загрузки — чтобы долг пересчитывался «на лету»
  const loadedSales = useMemo(() => {
    const m = {}; (day.data?.salesData || []).forEach(s => { m[s.shop_id] = s }); return m
  }, [day.data])
  const balances = useMemo(() => {
    const m = {}; (day.data?.balances || []).forEach(b => { m[b.shop_id] = b }); return m
  }, [day.data])

  if (refs.error) return <ErrorBox error={refs.error} onRetry={refs.reload} />
  if (day.error) return <ErrorBox error={day.error} onRetry={day.reload} />
  if (refs.loading || day.loading || !refs.data || !day.data) return <Loading />

  const { shops, staff, materials, templates } = refs.data
  const dayId = day.data.day.id
  const isToday = date === todayStr()
  const couriers = staff.filter(p => p.role === 'courier')

  function liveDebt(shopId) {
    const b = balances[shopId]
    const base = Number(b?.debt) || 0
    const was = loadedSales[shopId], now = sales[shopId]
    return base - (saleValue(was) - salePaid(was)) + (saleValue(now) - salePaid(now))
  }

  function updateSale(shop, fields) {
    const cur = salesRef.current[shop.id] || {
      day_id: dayId, shop_id: shop.id, quantity: 0, returns: 0, bonus: 0,
      price: Number(shop.default_price) || 0, paid_cash: 0, paid_kaspi: 0,
    }
    const upd = { ...cur, ...fields }
    salesRef.current = { ...salesRef.current, [shop.id]: upd }
    setSales(salesRef.current)
    queueSave(`sale_${dayId}_${shop.id}`, () => {
      const s = salesRef.current[shop.id]
      return supabase.from('sales').upsert({
        day_id: dayId, shop_id: shop.id,
        quantity: s.quantity || 0, returns: s.returns || 0, bonus: s.bonus || 0,
        price: Number(s.price) || 0,
        paid_cash: Number(s.paid_cash) || 0, paid_kaspi: Number(s.paid_kaspi) || 0,
        payment_type: (Number(s.paid_kaspi) || 0) > (Number(s.paid_cash) || 0) ? 'Каспи' : 'Наличка',
      }, { onConflict: 'day_id,shop_id' })
    })
  }

  function saveBaked(val) {
    setBaked(val); setBakedModal(false)
    queueSave(`baked_${dayId}`, () => supabase.from('days').update({ baked: val }).eq('id', dayId), 0)
  }

  // ── расходы (только владелец) ──
  async function addExpense(name, amount, category) {
    const { data, error } = await supabase.from('expenses').insert({ day_id: dayId, name, amount, category }).select().single()
    if (error) { alert('Не сохранилось — проверь интернет'); return }
    setExpenses(prev => [...prev, data])
  }
  function updateExpense(id, fields) {
    setExpenses(prev => prev.map(e => e.id === id ? { ...e, ...fields } : e))
    queueSave(`exp_${id}_${Object.keys(fields)[0]}`, () => supabase.from('expenses').update(fields).eq('id', id), 600)
  }
  async function removeExpense(id) {
    setExpenses(prev => prev.filter(e => e.id !== id))
    queueSave(`exp_del_${id}`, () => supabase.from('expenses').delete().eq('id', id), 0)
  }

  // ── какие магазины показывать ──
  const myShops = isOwner ? shops : shops.filter(s => s.courier_id === profile.id)
  let visible = myShops
  if (isOwner) {
    if (filter === 'mine') visible = shops.filter(s => !s.courier_id || !couriers.find(c => c.id === s.courier_id))
    else if (filter === 'todo') visible = shops.filter(s => !filled(sales[s.id]))
    else if (filter === 'debt') visible = shops.filter(s => liveDebt(s.id) > 0)
    else if (filter !== 'all') visible = shops.filter(s => s.courier_id === filter)
  } else if (filter === 'todo') visible = myShops.filter(s => !filled(sales[s.id]))
  else if (filter === 'debt') visible = myShops.filter(s => liveDebt(s.id) > 0)
  if (search.trim()) visible = visible.filter(s => s.name.toLowerCase().includes(search.trim().toLowerCase()))

  const scopeSales = isOwner ? Object.values(sales) : myShops.map(s => sales[s.id]).filter(Boolean)
  const stats = calcDayStats(scopeSales, expenses, [], [])
  const doneCount = myShops.filter(s => filled(sales[s.id])).length
  const remaining = dayRemaining(baked, stats.given)
  const progressPct = baked > 0 ? Math.min(100, Math.round((stats.given / baked) * 100)) : 0
  const myDebt = myShops.reduce((a, s) => a + Math.max(0, liveDebt(s.id)), 0)

  // напоминание: вчера ничего не внесено
  const ySales = day.data.ySales || []
  const yFilled = sh => ySales.some(s => s.shop_id === sh.id && filled(s))
  const yReminders = isToday ? (isOwner
    ? [{ id: null, name: 'Мои магазины', shops: shops.filter(s => !s.courier_id) }, ...couriers.map(c => ({ ...c, shops: shops.filter(s => s.courier_id === c.id) }))]
    : [{ id: profile.id, name: 'Мои магазины', shops: myShops }]
  ).filter(g => g.shops.length > 0 && !g.shops.some(yFilled)) : []

  const filterOptions = isOwner
    ? [{ value:'all', label:`Все ${shops.length}` }, { value:'todo', label:'Не заполнены' }, { value:'debt', label:'С долгом' },
       ...(couriers.length ? [{ value:'mine', label:'Мои' }] : []),
       ...couriers.map(c => ({ value:c.id, label:c.name }))]
    : [{ value:'mine', label:`Все ${myShops.length}` }, { value:'todo', label:'Не заполнены' }, { value:'debt', label:'С долгом' }]

  return (
    <div className="page fade-in">
      {bakedModal && <BakedModal date={date} initial={baked} onSave={saveBaked} onClose={() => setBakedModal(false)} />}
      {payShop && <PayModal shop={payShop} sale={sales[payShop.id]} debt={liveDebt(payShop.id)}
        onSave={f => { updateSale(payShop, f); setPayShop(null) }} onClose={() => setPayShop(null)} />}

      {/* ── HEADER ── */}
      <div className="header">
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:10 }}>
          <button onClick={() => setDate(d => dateAdd(d, -1))} className="nav-arrow">‹</button>
          <div style={{ flex:1, position:'relative' }}>
            <input type="date" value={date} max={todayStr()} onChange={e => e.target.value && setDate(e.target.value)}
              style={{ position:'absolute', inset:0, opacity:0, width:'100%', height:'100%', zIndex:2 }} />
            <div className="date-pill">📅 {isToday ? 'Сегодня, ' : ''}{dateLong(date)}</div>
          </div>
          <button onClick={() => setDate(d => dateAdd(d, 1))} className="nav-arrow" style={{ opacity: isToday ? 0.25 : 1 }} disabled={isToday}>›</button>
        </div>

        {isOwner ? (
          <div style={{ display:'grid', gridTemplateColumns:'repeat(4, 1fr)', gap:5, marginBottom:8 }}>
            <MiniTile label="Продажи"  value={fmtMoney(stats.revenue)} color="var(--blue)" />
            <MiniTile label="Получено" value={fmtMoney(stats.received)} color="var(--text)" />
            <MiniTile label="Расходы"  value={fmtMoney(stats.totalCosts)} color="var(--red)" />
            <MiniTile label="Прибыль"  value={fmtMoney(stats.profit)} color={stats.profit >= 0 ? 'var(--green)' : 'var(--red)'} />
          </div>
        ) : (
          <div style={{ display:'grid', gridTemplateColumns:'repeat(3, 1fr)', gap:5, marginBottom:8 }}>
            <MiniTile label="Продажи"  value={fmtMoney(stats.revenue)} color="var(--blue)" />
            <MiniTile label="💵 Налички" value={fmtMoney(stats.byPayment['Наличка'])} color="var(--green)" />
            <MiniTile label="Долг магазинов" value={fmtMoney(myDebt)} color={myDebt > 0 ? 'var(--accent)' : 'var(--muted)'} />
          </div>
        )}

        {isOwner && baked > 0 && (
          <div style={{ marginBottom:8 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:4, fontSize:11, fontWeight:600, color:'var(--muted)' }}>
              <span>🥖 выдано <b style={{ color:'var(--green)' }}>{stats.given}</b> из <b style={{ color:'var(--text)' }}>{baked}</b></span>
              <span style={{ display:'flex', alignItems:'center', gap:6 }}>
                <span style={{ color: remaining > 0 ? 'var(--accent)' : 'var(--green)', fontWeight:700 }}>🖐 на руках: {remaining}</span>
                <button onClick={() => setBakedModal(true)} className="icon-btn">✏️</button>
              </span>
            </div>
            <div className="progress"><div style={{ width: progressPct + '%', background: progressPct >= 100 ? 'var(--green)' : 'var(--accent)' }} /></div>
          </div>
        )}
        {isOwner && !baked && (
          <button onClick={() => setBakedModal(true)} className="link-btn" style={{ marginBottom:8 }}>🥖 Указать, сколько испёк</button>
        )}

        {isOwner && (
          <div style={{ display:'flex', gap:4 }}>
            {[{ key:'shops', label:`🏪 Магазины ${doneCount}/${myShops.length}` }, { key:'expenses', label:`💸 Расходы${expenses.length ? ` (${expenses.length})` : ''}` }].map(t => (
              <button key={t.key} onClick={() => { setTab(t.key); window.scrollTo(0, 0) }} className={'seg' + (tab === t.key ? ' active' : '')}>{t.label}</button>
            ))}
          </div>
        )}
      </div>

      {/* ── МАГАЗИНЫ ── */}
      {tab === 'shops' && (
        <div style={{ padding:'10px 12px 0' }}>
          {yReminders.length > 0 && (
            <button onClick={() => { setDate(dateAdd(date, -1)); setFilter(isOwner && yReminders.length === 1 ? (yReminders[0].id || 'mine') : isOwner ? 'all' : 'mine') }} className="reminder">
              ⏰ Вчера ничего не внесено: <b>{yReminders.map(g => g.name).join(', ')}</b> — открыть вчера ›
            </button>
          )}

          {!isOwner && <div style={{ fontSize:12, color:'var(--muted)', margin:'2px 2px 8px' }}>Заполнено {doneCount} из {myShops.length}</div>}
          <Chips options={filterOptions} value={filter} onChange={setFilter} />
          {myShops.length > 8 && (
            <input className="input" placeholder="🔍 Найти магазин" value={search} onChange={e => setSearch(e.target.value)} style={{ marginBottom:8 }} />
          )}

          {myShops.length === 0 && (
            <div className="empty">{isOwner ? 'Добавьте магазины в Настройках' : 'За вами пока не закреплены магазины. Попросите владельца назначить их в Настройках.'}</div>
          )}
          {myShops.length > 0 && visible.length === 0 && <div className="empty">Ничего не найдено</div>}

          {visible.map(sh => (
            <ShopCard key={sh.id} shop={sh} sale={sales[sh.id]} debt={liveDebt(sh.id)}
              debtSince={balances[sh.id]?.debt_since}
              courier={isOwner ? couriers.find(c => c.id === sh.courier_id) : null}
              onChange={f => updateSale(sh, f)} onPay={() => setPayShop(sh)} />
          ))}

          {scopeSales.length > 0 && (
            <div className="summary">
              <Row label="Продано" value={stats.sold + ' шт'} />
              {stats.returns > 0 && <Row label="↩ Возврат" value={stats.returns + ' шт'} valColor="var(--red)" />}
              {stats.bonus > 0 && <Row label="🎁 Бонус" value={stats.bonus + ' шт'} valColor="var(--accent)" />}
              <div className="hr" />
              <Row label="Сумма продаж" value={fmtMoney(stats.revenue)} bold />
              <Row label="💵 Получено наличкой" value={fmtMoney(stats.byPayment['Наличка'])} />
              <Row label="📱 Получено Каспи" value={fmtMoney(stats.byPayment['Каспи'])} />
              {stats.revenue - stats.received !== 0 && (
                <Row label={stats.revenue > stats.received ? 'Ушло в долг' : 'Погашено долгов'}
                  value={fmtMoney(Math.abs(stats.revenue - stats.received))} valColor="var(--accent)" />
              )}
            </div>
          )}
        </div>
      )}

      {/* ── РАСХОДЫ ── */}
      {isOwner && tab === 'expenses' && (
        <ExpensesTab expenses={expenses} materials={materials} templates={templates}
          onAdd={addExpense} onUpdate={updateExpense} onRemove={removeExpense} />
      )}
    </div>
  )
}

function ShopCard({ shop, sale, debt, debtSince, courier, onChange, onPay }) {
  const s = sale || {}
  const [editPrice, setEditPrice] = useState(false)
  const price = s.price != null && sale ? Number(s.price) : Number(shop.default_price) || 0
  const sum = saleValue({ ...s, price })
  const paid = salePaid(s)
  const isFilled = filled(sale)
  const priceDiffers = sale && Number(s.price) !== Number(shop.default_price)

  return (
    <div className={'card shop-card' + (isFilled ? ' done' : '')}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:8, marginBottom:10 }}>
        <div style={{ minWidth:0 }}>
          <div style={{ fontWeight:800, fontSize:15, display:'flex', alignItems:'center', gap:6 }}>
            {isFilled && <span style={{ color:'var(--green)', fontSize:13 }}>✓</span>}{shop.name}
          </div>
          {courier && <div style={{ fontSize:11, color:'var(--muted)', marginTop:1 }}>🚚 {courier.name}</div>}
        </div>
        {debt > 0.5 && (
          <span className="badge" title="Долг магазина">долг {fmtMoney(debt)}{debtSince ? ` · с ${fmtDate(debtSince).slice(0,5)}` : ''}</span>
        )}
        {debt < -0.5 && <span className="badge green">переплата {fmtMoney(-debt)}</span>}
      </div>

      <div style={{ display:'grid', gridTemplateColumns:'1.25fr 1fr 1fr', gap:6 }}>
        <div><div className="field-label">Продано</div>
          <Stepper value={s.quantity} onChange={v => onChange({ quantity: v, ...(sale ? {} : { price }) })} />
        </div>
        <div><div className="field-label" style={{ color:'rgba(239,68,68,.85)' }}>↩ Возврат</div>
          <Stepper value={s.returns} color="var(--red)" onChange={v => onChange({ returns: v, ...(sale ? {} : { price }) })} />
        </div>
        <div><div className="field-label" style={{ color:'rgba(245,166,35,.9)' }}>🎁 Бонус</div>
          <Stepper value={s.bonus} color="var(--accent)" onChange={v => onChange({ bonus: v, ...(sale ? {} : { price }) })} />
        </div>
      </div>

      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginTop:10, gap:8 }}>
        {editPrice ? (
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ fontSize:12, color:'var(--muted)' }}>Цена</span>
            <input className="input" type="number" inputMode="decimal" autoFocus defaultValue={price || ''}
              onBlur={e => { onChange({ price: parseFloat(e.target.value) || 0 }); setEditPrice(false) }}
              onKeyDown={e => e.key === 'Enter' && e.target.blur()} style={{ width:80, padding:'5px 8px' }} />
          </div>
        ) : (
          <button className="link-btn" onClick={() => setEditPrice(true)} style={{ color: priceDiffers ? 'var(--accent)' : undefined }}>
            по {price} ₸ ✏️
          </button>
        )}
        <div style={{ fontWeight:800, fontSize:16, color: sum > 0 ? 'var(--text)' : 'var(--muted)' }}>{sum ? fmtMoney(sum) : '—'}</div>
      </div>

      <button onClick={onPay} className={'pay-btn' + (paid > 0 ? ' paid' : sum > 0 ? ' due' : '')}>
        {paid > 0 ? (
          <span>💰 Получено {fmtMoney(paid)}
            <span style={{ color:'var(--muted)', fontWeight:500 }}>
              {Number(s.paid_cash) > 0 && Number(s.paid_kaspi) > 0 ? ` (нал ${fmtMoney(s.paid_cash)} + Каспи ${fmtMoney(s.paid_kaspi)})`
                : Number(s.paid_kaspi) > 0 ? ' Каспи' : ' наличкой'}
            </span>
          </span>
        ) : sum > 0 ? '💰 Отметить оплату' : debt > 0.5 ? '💰 Принять оплату долга' : '💰 Оплата'}
      </button>
    </div>
  )
}

function PayModal({ shop, sale, debt, onSave, onClose }) {
  const sum = saleValue(sale)
  const [cash, setCash] = useState(sale?.paid_cash ? String(Number(sale.paid_cash)) : '')
  const [kaspi, setKaspi] = useState(sale?.paid_kaspi ? String(Number(sale.paid_kaspi)) : '')
  const total = (parseFloat(cash) || 0) + (parseFloat(kaspi) || 0)
  // долг без учёта сегодняшней оплаты
  const debtBefore = debt + salePaid(sale)
  const after = debtBefore - total
  const quick = [
    sum > 0 && { label: `Всё наличкой ${fmtMoney(sum)}`, c: sum, k: 0 },
    sum > 0 && { label: `Всё Каспи ${fmtMoney(sum)}`, c: 0, k: sum },
    debtBefore > sum + 0.5 && { label: `Весь долг наличкой ${fmtMoney(debtBefore)}`, c: debtBefore, k: 0 },
  ].filter(Boolean)

  return (
    <Modal onClose={onClose}>
      <div style={{ fontSize:18, fontWeight:800, marginBottom:2 }}>💰 {shop.name}</div>
      <div style={{ fontSize:13, color:'var(--muted)', marginBottom:14 }}>
        Сегодня на {fmtMoney(sum)}{debtBefore - sum > 0.5 ? ` · старый долг ${fmtMoney(debtBefore - sum)}` : ''}
      </div>
      <div style={{ display:'flex', flexWrap:'wrap', gap:6, marginBottom:14 }}>
        {quick.map(q => (
          <button key={q.label} className="chip" onClick={() => { setCash(q.c ? String(Math.round(q.c)) : ''); setKaspi(q.k ? String(Math.round(q.k)) : '') }}>{q.label}</button>
        ))}
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginBottom:14 }}>
        <div><div className="field-label">💵 Наличка</div>
          <input className="input big" type="number" inputMode="numeric" value={cash} placeholder="0" onChange={e => setCash(e.target.value)} />
        </div>
        <div><div className="field-label">📱 Каспи</div>
          <input className="input big" type="number" inputMode="numeric" value={kaspi} placeholder="0" onChange={e => setKaspi(e.target.value)} />
        </div>
      </div>
      <div className="summary" style={{ marginBottom:14 }}>
        <Row label="Получено" value={fmtMoney(total)} bold />
        <Row label={after >= 0 ? 'Останется долг' : 'Переплата'} value={fmtMoney(Math.abs(after))}
          valColor={after > 0.5 ? 'var(--accent)' : 'var(--green)'} />
      </div>
      <div style={{ display:'flex', gap:8 }}>
        <button className="btn btn-ghost" onClick={onClose} style={{ flex:1 }}>Отмена</button>
        <button className="btn btn-primary" style={{ flex:2 }}
          onClick={() => onSave({ paid_cash: parseFloat(cash) || 0, paid_kaspi: parseFloat(kaspi) || 0, ...(sale ? {} : { price: Number(shop.default_price) || 0 }) })}>
          Сохранить
        </button>
      </div>
    </Modal>
  )
}

function BakedModal({ date, initial, onSave, onClose }) {
  const [v, setV] = useState(initial ? String(initial) : '')
  const n = parseInt(v) || 0
  return (
    <Modal onClose={onClose}>
      <div style={{ textAlign:'center' }}>
        <div style={{ fontSize:44, marginBottom:6 }}>🥖</div>
        <div style={{ fontSize:17, fontWeight:800, marginBottom:4 }}>{dateLong(date)}</div>
        <div style={{ fontSize:13, color:'var(--muted)', marginBottom:16 }}>Сколько лепёшек испёк?</div>
        <input className="input" type="number" inputMode="numeric" value={v} autoFocus placeholder="0"
          onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && n > 0 && onSave(n)}
          style={{ textAlign:'center', fontSize:28, fontWeight:800, padding:14, marginBottom:14 }} />
        <div style={{ display:'flex', gap:8 }}>
          <button className="btn btn-ghost" onClick={onClose} style={{ flex:1 }}>Позже</button>
          <button className="btn btn-primary" onClick={() => onSave(n)} disabled={n <= 0} style={{ flex:2, opacity: n > 0 ? 1 : .4 }}>Готово ✓</button>
        </div>
      </div>
    </Modal>
  )
}

function ExpensesTab({ expenses, materials, templates, onAdd, onUpdate, onRemove }) {
  const byCat = expensesByCat(expenses)
  const total = Object.values(byCat).reduce((a, b) => a + b, 0)
  return (
    <div style={{ padding:'12px 12px 0' }}>
      {templates.length > 0 && (
        <div style={{ marginBottom:10 }}>
          <div className="field-label">Быстро добавить</div>
          <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
            {templates.map(t => (
              <button key={t.id} className="chip" onClick={() => onAdd(t.name, Number(t.amount) || 0, TPL_CAT[t.category] || '💸 Расходы')}>
                + {t.name} {Number(t.amount) ? fmtMoney(t.amount) : ''}
              </button>
            ))}
          </div>
        </div>
      )}
      {materials.length > 0
        ? <MaterialPicker materials={materials} onAdd={(m, qty) => onAdd(`${m.name} × ${qty} ${m.unit}`, qty * (Number(m.price_per_unit) || 0), m.category || '💸 Расходы')} />
        : <div className="empty" style={{ padding:14 }}>Добавьте материалы в Настройках → Справочник</div>}
      <button className="link-btn" style={{ marginBottom:12 }} onClick={() => onAdd('', 0, '💸 Расходы')}>+ Другой расход</button>

      {CATS.map(cat => {
        const items = expenses.filter(e => (e.category || '💸 Расходы') === cat)
        if (!items.length) return null
        const color = CAT_COLOR[cat]
        return (
          <div key={cat} style={{ marginBottom:8 }}>
            <div style={{ display:'flex', justifyContent:'space-between', marginBottom:4, fontSize:10, color, fontWeight:800, textTransform:'uppercase', letterSpacing:.8 }}>
              <span>{cat}</span><span>{fmtMoney(byCat[cat])}</span>
            </div>
            {items.map(e => (
              <div className="card" key={e.id} style={{ marginBottom:6, padding:10 }}>
                <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                  <input className="input" value={e.name || ''} placeholder="Описание" onChange={ev => onUpdate(e.id, { name: ev.target.value })} style={{ flex:1.5 }} />
                  <input className="input" type="number" inputMode="decimal" value={e.amount || ''} placeholder="₸"
                    onChange={ev => onUpdate(e.id, { amount: parseFloat(ev.target.value) || 0 })} style={{ flex:1 }} />
                  <select className="select" value={e.category || '💸 Расходы'} onChange={ev => onUpdate(e.id, { category: ev.target.value })} style={{ width:44, padding:'8px 2px' }}>
                    {CATS.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button onClick={() => onRemove(e.id)} className="icon-btn" style={{ color:'var(--red)', fontSize:22 }}>×</button>
                </div>
              </div>
            ))}
          </div>
        )
      })}
      {expenses.length === 0 && <div className="empty">Расходов за этот день нет</div>}
      {expenses.length > 0 && (
        <div className="summary"><Row label="Итого расходов" value={fmtMoney(total)} valColor="var(--red)" bold size={14} /></div>
      )}
    </div>
  )
}

function MaterialPicker({ materials, onAdd }) {
  const [selId, setSelId] = useState('')
  const [qty, setQty] = useState(1)
  const mat = materials.find(m => m.id === selId)
  return (
    <div className="card" style={{ borderColor:'rgba(245,131,74,0.25)', padding:10 }}>
      <div className="field-label" style={{ color:'var(--orange)' }}>Из справочника</div>
      <select className="select" value={selId} onChange={e => { setSelId(e.target.value); setQty(1) }} style={{ marginBottom:8 }}>
        <option value="">Выбрать…</option>
        {materials.map(m => <option key={m.id} value={m.id}>{m.name} — {m.price_per_unit} ₸/{m.unit}</option>)}
      </select>
      <div style={{ display:'flex', gap:8, alignItems:'center' }}>
        <div style={{ width:130 }}><Stepper value={qty} step={0.5} onChange={v => setQty(Math.max(0.5, v))} /></div>
        <button onClick={() => { if (mat) { onAdd(mat, qty); setSelId(''); setQty(1) } }} disabled={!mat}
          className="btn" style={{ flex:1, background: mat ? 'var(--orange)' : 'var(--bg)', color: mat ? '#fff' : 'var(--muted)', padding:10 }}>
          {mat ? `+ ${fmtMoney(qty * mat.price_per_unit)}` : 'Добавить'}
        </button>
      </div>
    </div>
  )
}

function MiniTile({ label, value, color }) {
  return (
    <div className="mini-tile">
      <div className="tile-label">{label}</div>
      <div style={{ fontSize:13, fontWeight:800, color, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{value}</div>
    </div>
  )
}
