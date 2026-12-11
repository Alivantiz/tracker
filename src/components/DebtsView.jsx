import { useState } from 'react'
import { supabase, must } from '../supabase'
import { useAuth } from '../auth'
import { Loading, ErrorBox, useLoad, Row, Chips, Modal } from '../ui'
import { todayStr, fmtMoney, fmtDate, daysBetween, saleValue, salePaid } from '../utils'

export default function DebtsView() {
  const { isOwner, profile } = useAuth()
  const [who, setWho] = useState('all')
  const [openShop, setOpenShop] = useState(null)
  const [showZero, setShowZero] = useState(false)

  const q = useLoad(async () => {
    const [shops, balances, staff] = await Promise.all([
      must(supabase.from('shops').select('*').order('sort_order')),
      must(supabase.rpc('shop_balances')),
      must(supabase.from('profiles').select('id,name,role').order('created_at')),
    ])
    return { shops, balances, staff }
  }, [])

  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />
  if (q.loading) return <Loading />

  const { shops, balances, staff } = q.data
  const couriers = staff.filter(p => p.role === 'courier')
  const bal = Object.fromEntries(balances.map(b => [b.shop_id, b]))
  let list = isOwner ? shops : shops.filter(s => s.courier_id === profile.id)
  if (isOwner && who !== 'all') list = list.filter(s => who === 'mine' ? !s.courier_id : s.courier_id === who)

  const rows = list.map(s => ({ shop: s, ...(bal[s.id] || {}), debt: Number(bal[s.id]?.debt) || 0 }))
  const debtors = rows.filter(r => r.debt > 0.5).sort((a, b) => b.debt - a.debt)
  const overpaid = rows.filter(r => r.debt < -0.5)
  const total = debtors.reduce((a, r) => a + r.debt, 0)
  const today = todayStr()

  return (
    <div className="page fade-in">
      {openShop && (
        <ShopLedger shop={openShop} balance={bal[openShop.id]} isOwner={isOwner}
          onClose={changed => { setOpenShop(null); if (changed) q.reload() }} />
      )}
      <div className="header">
        <div style={{ fontSize:20, fontWeight:800, marginBottom:8 }}>Долги магазинов</div>
        <div style={{ display:'flex', alignItems:'baseline', gap:10 }}>
          <div style={{ fontSize:28, fontWeight:800, color: total > 0 ? 'var(--accent)' : 'var(--green)' }}>{fmtMoney(total)}</div>
          <div style={{ fontSize:13, color:'var(--muted)' }}>{debtors.length ? `должны ${debtors.length} маг.` : 'никто не должен 🎉'}</div>
        </div>
      </div>

      <div style={{ padding:'10px 12px 0' }}>
        {isOwner && couriers.length > 0 && (
          <Chips value={who} onChange={setWho}
            options={[{ value:'all', label:'Все' }, { value:'mine', label:'Мои' }, ...couriers.map(c => ({ value:c.id, label:c.name }))]} />
        )}

        {debtors.map(r => {
          const age = r.debt_since ? daysBetween(r.debt_since, today) : 0
          const courier = couriers.find(c => c.id === r.shop.courier_id)
          return (
            <button key={r.shop.id} className="card list-row" onClick={() => setOpenShop(r.shop)}>
              <div style={{ minWidth:0, textAlign:'left' }}>
                <div style={{ fontWeight:800, fontSize:15 }}>{r.shop.name}</div>
                <div style={{ fontSize:12, color: age >= 3 ? 'var(--red)' : 'var(--muted)', marginTop:2 }}>
                  {r.debt_since ? `с ${fmtDate(r.debt_since)} · ${age === 0 ? 'сегодня' : age === 1 ? '1 день' : age + ' дн.'}` : ''}
                  {isOwner && courier ? <span style={{ color:'var(--muted)' }}> · 🚚 {courier.name}</span> : null}
                </div>
                {r.last_payment && <div style={{ fontSize:11, color:'var(--muted)', marginTop:1 }}>последняя оплата {fmtDate(r.last_payment)}</div>}
              </div>
              <div style={{ textAlign:'right' }}>
                <div style={{ fontWeight:800, fontSize:16, color:'var(--accent)' }}>{fmtMoney(r.debt)}</div>
                <div style={{ fontSize:11, color:'var(--muted)' }}>принять ›</div>
              </div>
            </button>
          )
        })}

        {overpaid.length > 0 && (
          <>
            <div className="section-title" style={{ marginTop:16 }}>Переплатили (зачтётся в следующий раз)</div>
            {overpaid.map(r => (
              <button key={r.shop.id} className="card list-row" onClick={() => setOpenShop(r.shop)}>
                <span style={{ fontWeight:700 }}>{r.shop.name}</span>
                <span style={{ color:'var(--green)', fontWeight:800 }}>{fmtMoney(-r.debt)}</span>
              </button>
            ))}
          </>
        )}

        <button className="section-title link-btn" style={{ marginTop:16, textDecoration:'none' }} onClick={() => setShowZero(v => !v)}>
          <span>Без долга ({rows.filter(r => Math.abs(r.debt) <= 0.5).length}) {showZero ? '▴' : '▾'}</span>
        </button>
        {showZero && <div className="card" style={{ padding:'4px 14px' }}>
          {rows.filter(r => Math.abs(r.debt) <= 0.5).map(r => (
            <button key={r.shop.id} onClick={() => setOpenShop(r.shop)} className="plain-row">
              <span>{r.shop.name}</span><span style={{ color:'var(--green)' }}>✓ 0 ₸</span>
            </button>
          ))}
          {rows.every(r => Math.abs(r.debt) > 0.5) && <div style={{ padding:10, color:'var(--muted)', fontSize:13 }}>—</div>}
        </div>}
      </div>
    </div>
  )
}

// История магазина: продажи, оплаты, приём оплаты долга
function ShopLedger({ shop, balance, isOwner, onClose }) {
  const [mode, setMode] = useState(null) // 'pay' | 'adjust'
  const [changed, setChanged] = useState(false)
  const q = useLoad(async () => {
    const [sales, payments] = await Promise.all([
      must(supabase.from('sales').select('quantity,returns,price,paid_cash,paid_kaspi,days!inner(date)').eq('shop_id', shop.id)),
      must(supabase.from('payments').select('*').eq('shop_id', shop.id).order('date', { ascending:false })),
    ])
    return { sales, payments }
  }, [shop.id, changed])

  const debt = Number(balance?.debt) || 0

  async function savePayment({ amount, method, date, note, kind }) {
    const { error } = await supabase.from('payments').insert({ shop_id: shop.id, amount, method, date, note: note || null, kind })
    if (error) { alert('Не сохранилось: ' + error.message); return }
    setMode(null); setChanged(c => !c)
    onClose(true)
  }
  async function removePayment(id) {
    if (!confirm('Удалить эту оплату?')) return
    const { error } = await supabase.from('payments').delete().eq('id', id)
    if (error) { alert('Не удалилось: ' + error.message); return }
    onClose(true)
  }

  // лента событий
  const events = []
  if (q.data) {
    q.data.sales.forEach(s => {
      const d = s.days.date, v = saleValue(s), p = salePaid(s)
      if (v) events.push({ date: d, label: `Взяли ${(s.quantity || 0) - (s.returns || 0)} шт`, amount: -v })
      const how = Number(s.paid_cash) && Number(s.paid_kaspi) ? ` (нал ${fmtMoney(s.paid_cash)} + Каспи ${fmtMoney(s.paid_kaspi)})` : Number(s.paid_kaspi) ? ' · Каспи' : ' · наличка'
      if (p) events.push({ date: d, label: `Оплата при развозе${how}`, amount: p })
    })
    q.data.payments.forEach(p => events.push({
      date: p.date, label: p.kind === 'adjust' ? `Поправка${p.note ? ': ' + p.note : ''}` : `Оплата долга · ${p.method}${p.note ? ' · ' + p.note : ''}`,
      amount: Number(p.amount), id: p.id,
    }))
    events.sort((a, b) => b.date.localeCompare(a.date) || (a.amount > 0 ? -1 : 1))
  }

  return (
    <Modal onClose={() => onClose(false)}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:4 }}>
        <div style={{ fontSize:18, fontWeight:800 }}>{shop.name}</div>
        <button className="icon-btn" onClick={() => onClose(false)} style={{ fontSize:22 }}>×</button>
      </div>
      <div style={{ fontSize:14, marginBottom:14, color: debt > 0.5 ? 'var(--accent)' : 'var(--green)', fontWeight:800 }}>
        {debt > 0.5 ? `Должен ${fmtMoney(debt)}` : debt < -0.5 ? `Переплата ${fmtMoney(-debt)}` : 'Долга нет'}
        {debt > 0.5 && balance?.debt_since && <span style={{ color:'var(--muted)', fontWeight:500 }}> · с {fmtDate(balance.debt_since)}</span>}
      </div>

      {!mode && (
        <div style={{ display:'flex', gap:8, marginBottom:14 }}>
          <button className="btn btn-primary" style={{ flex:2 }} onClick={() => setMode('pay')}>💰 Принять оплату</button>
          {isOwner && <button className="btn btn-ghost" style={{ flex:1 }} onClick={() => setMode('adjust')}>Поправка</button>}
        </div>
      )}
      {mode && <PaymentForm mode={mode} debt={debt} onCancel={() => setMode(null)} onSave={savePayment} />}

      <div className="section-title">История</div>
      {q.loading && <div className="spinner" />}
      {q.error && <div style={{ color:'var(--red)', fontSize:13 }}>Не удалось загрузить. <button className="link-btn" onClick={q.reload}>Повторить</button></div>}
      {events.slice(0, 60).map((e, i) => (
        <div key={i} className="plain-row" style={{ cursor:'default' }}>
          <span style={{ fontSize:13 }}><span style={{ color:'var(--muted)' }}>{fmtDate(e.date).slice(0, 5)}</span> {e.label}</span>
          <span style={{ display:'flex', alignItems:'center', gap:6, whiteSpace:'nowrap' }}>
            <span style={{ color: e.amount > 0 ? 'var(--green)' : 'var(--text)', fontWeight:700, fontSize:13 }}>
              {e.amount > 0 ? '+' : '−'}{fmtMoney(Math.abs(e.amount))}
            </span>
            {e.id && <button className="icon-btn" style={{ color:'var(--red)' }} onClick={() => removePayment(e.id)}>×</button>}
          </span>
        </div>
      ))}
      {q.data && events.length === 0 && <div style={{ color:'var(--muted)', fontSize:13 }}>Пока пусто</div>}
    </Modal>
  )
}

function PaymentForm({ mode, debt, onCancel, onSave }) {
  const [amount, setAmount] = useState(mode === 'pay' && debt > 0 ? String(Math.round(debt)) : '')
  const [method, setMethod] = useState('Наличка')
  const [date, setDate] = useState(todayStr())
  const [note, setNote] = useState('')
  const [sign, setSign] = useState(1) // для поправки: +1 уменьшить долг, −1 добавить долг
  const n = parseFloat(amount) || 0

  return (
    <div className="card" style={{ borderColor:'var(--accent)', marginBottom:14 }}>
      {mode === 'adjust' && (
        <>
          <div style={{ fontSize:12, color:'var(--muted)', marginBottom:8 }}>
            Если долг в приложении не совпадает с реальным (например, долг был ещё до приложения) — поправь здесь.
          </div>
          <Chips value={sign} onChange={setSign} options={[{ value:-1, label:'Добавить долг' }, { value:1, label:'Списать долг' }]} />
        </>
      )}
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:8 }}>
        <div><div className="field-label">Сумма ₸</div>
          <input className="input big" type="number" inputMode="numeric" value={amount} autoFocus onChange={e => setAmount(e.target.value)} />
        </div>
        <div><div className="field-label">Дата</div>
          <input className="input" type="date" value={date} max={todayStr()} onChange={e => setDate(e.target.value)} style={{ padding:'10px 8px' }} />
        </div>
      </div>
      {mode === 'pay' && <Chips value={method} onChange={setMethod} options={[{ value:'Наличка', label:'💵 Наличка' }, { value:'Каспи', label:'📱 Каспи' }]} />}
      <input className="input" placeholder="Комментарий (необязательно)" value={note} onChange={e => setNote(e.target.value)} style={{ marginBottom:10 }} />
      {mode === 'pay' && n > 0 && (
        <Row label={debt - n >= 0 ? 'Останется долг' : 'Переплата'} value={fmtMoney(Math.abs(debt - n))} valColor={debt - n > 0.5 ? 'var(--accent)' : 'var(--green)'} />
      )}
      <div style={{ display:'flex', gap:8, marginTop:8 }}>
        <button className="btn btn-ghost" style={{ flex:1 }} onClick={onCancel}>Отмена</button>
        <button className="btn btn-primary" style={{ flex:2, opacity: n > 0 ? 1 : .4 }} disabled={n <= 0}
          onClick={() => onSave(mode === 'pay'
            ? { amount: n, method, date, note, kind: 'extra' }
            : { amount: n * sign, method: 'Поправка', date, note, kind: 'adjust' })}>
          Сохранить
        </button>
      </div>
    </div>
  )
}
