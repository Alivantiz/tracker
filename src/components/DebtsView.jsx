import { useState } from 'react'
import { ChevronRight, ChevronDown, X } from 'lucide-react'
import { supabase, must } from '../supabase'
import { useAuth } from '../auth'
import { Loading, ErrorBox, useLoad, KV, Chips, Segmented, Sheet } from '../ui'
import { todayStr, fmtMoney, fmtDate, dateShort, daysBetween, saleValue, salePaid } from '../utils'

const ageText = n => n === 0 ? 'сегодня' : n === 1 ? '1 день' : n < 5 ? `${n} дня` : `${n} дней`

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
    .filter(r => !r.shop.archived || Math.abs(r.debt) > 0.5)
  const debtors = rows.filter(r => r.debt > 0.5).sort((a, b) => b.debt - a.debt)
  const overpaid = rows.filter(r => r.debt < -0.5)
  const zero = rows.filter(r => Math.abs(r.debt) <= 0.5)
  const total = debtors.reduce((a, r) => a + r.debt, 0)
  const today = todayStr()

  return (
    <div className="page">
      {openShop && <ShopLedger shop={openShop} balance={bal[openShop.id]} isOwner={isOwner} me={profile.id}
        onClose={changed => { setOpenShop(null); if (changed) q.reload() }} />}

      <div style={{ padding:'20px 0 4px' }}>
        <div className="muted" style={{ fontSize:14 }}>Магазины должны</div>
        <div className="hero-number" style={{ marginTop:4 }}>{fmtMoney(total)}</div>
        <div className="muted" style={{ fontSize:14, marginTop:4 }}>
          {debtors.length ? `${debtors.length} ${debtors.length === 1 ? 'магазин' : debtors.length < 5 ? 'магазина' : 'магазинов'} с долгом` : 'Долгов нет'}
        </div>
      </div>

      {isOwner && couriers.length > 0 && (
        <div style={{ marginTop:12 }}>
          <Chips value={who} onChange={setWho} options={[{ value:'all', label:'Все' }, { value:'mine', label:'Мои' }, ...couriers.map(c => ({ value:c.id, label:c.name }))]} />
        </div>
      )}

      {debtors.length > 0 && (
        <>
          <div className="section-label">С долгом</div>
          <div className="group">
            {debtors.map(r => {
              const age = r.debt_since ? daysBetween(r.debt_since, today) : 0
              const courier = couriers.find(c => c.id === r.shop.courier_id)
              return (
                <button key={r.shop.id} className="row" onClick={() => setOpenShop(r.shop)}>
                  <div className="row-main">
                    <div className="row-title">{r.shop.name}{r.shop.archived ? ' · в архиве' : ''}</div>
                    <div className="row-sub">
                      {r.debt_since && <span className={age >= 3 ? 'neg' : ''}>с {fmtDate(r.debt_since).slice(0, 5)}, {ageText(age)}</span>}
                      {isOwner && courier ? ` · ${courier.name}` : ''}
                    </div>
                  </div>
                  <span className="row-value">{fmtMoney(r.debt)}</span>
                  <ChevronRight size={18} strokeWidth={1.5} className="chev" />
                </button>
              )
            })}
          </div>
        </>
      )}

      {overpaid.length > 0 && (
        <>
          <div className="section-label">Переплатили — зачтётся в следующий раз</div>
          <div className="group">
            {overpaid.map(r => (
              <button key={r.shop.id} className="row" onClick={() => setOpenShop(r.shop)}>
                <span className="row-title">{r.shop.name}</span>
                <span className="row-value pos">{fmtMoney(-r.debt)}</span>
                <ChevronRight size={18} strokeWidth={1.5} className="chev" />
              </button>
            ))}
          </div>
        </>
      )}

      {zero.length > 0 && (
        <>
          <button className="section-label link" style={{ width:'100%' }} onClick={() => setShowZero(v => !v)}>
            <span>Без долга · {zero.length}</span>{showZero ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
          {showZero && (
            <div className="group">
              {zero.map(r => (
                <button key={r.shop.id} className="row" onClick={() => setOpenShop(r.shop)}>
                  <span className="row-title">{r.shop.name}</span>
                  <ChevronRight size={18} strokeWidth={1.5} className="chev" />
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// История магазина и приём оплаты
function ShopLedger({ shop, balance, isOwner, me, onClose }) {
  const [mode, setMode] = useState(null) // 'pay' | 'adjust'
  const q = useLoad(async () => {
    const [sales, payments] = await Promise.all([
      must(supabase.from('sales').select('quantity,returns,price,paid_cash,paid_kaspi,days!inner(date)').eq('shop_id', shop.id)),
      must(supabase.from('payments').select('*').eq('shop_id', shop.id).order('date', { ascending:false })),
    ])
    return { sales, payments }
  }, [shop.id])

  const debt = Number(balance?.debt) || 0

  async function savePayment(p) {
    const { error } = await supabase.from('payments').insert({ shop_id: shop.id, ...p, note: p.note || null })
    if (error) { alert(/42501|policy/.test(error.code + error.message) ? 'Нет прав на это действие' : 'Не сохранилось: ' + error.message); return }
    onClose(true)
  }
  async function removePayment(id) {
    if (!confirm('Удалить эту запись?')) return
    const { error } = await supabase.from('payments').delete().eq('id', id)
    if (error) { alert('Не удалилось: ' + error.message); return }
    onClose(true)
  }
  const canDelete = p => isOwner || (p.kind === 'extra' && p.created_by === me && Date.now() - new Date(p.created_at) < 86400000)

  const events = []
  if (q.data) {
    q.data.sales.forEach(s => {
      const d = s.days.date, v = saleValue(s), p = salePaid(s)
      const cash = Number(s.paid_cash) || 0, kaspi = Number(s.paid_kaspi) || 0
      if (v) events.push({ date: d, order: 0, label: `Взяли ${(s.quantity || 0) - (s.returns || 0)} шт`, amount: -v })
      if (p) events.push({ date: d, order: 1, label: cash && kaspi ? `Оплата: наличными ${fmtMoney(cash)}, Каспи ${fmtMoney(kaspi)}` : kaspi ? 'Оплата Каспи' : 'Оплата наличными', amount: p })
    })
    q.data.payments.forEach(p => events.push({
      date: p.date, order: 2, p,
      label: p.kind === 'adjust' ? `Поправка${p.note ? ': ' + p.note : ''}` : `Оплата долга, ${p.method === 'Каспи' ? 'Каспи' : 'наличными'}${p.note ? ' · ' + p.note : ''}`,
      amount: Number(p.amount),
    }))
    events.sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order)
  }

  return (
    <Sheet onClose={() => onClose(false)} title={shop.name}
      subtitle={debt > 0.5 ? `Должен ${fmtMoney(debt)}${balance?.debt_since ? ` с ${dateShort(balance.debt_since)}` : ''}` : debt < -0.5 ? `Переплата ${fmtMoney(-debt)}` : 'Долга нет'}>
      {!mode && (
        <div className="btn-row" style={{ marginBottom:8 }}>
          <button className="btn btn-primary" onClick={() => setMode('pay')}>Принять оплату</button>
          {isOwner && <button className="btn btn-secondary" style={{ flex:'0 0 auto' }} onClick={() => setMode('adjust')}>Поправка</button>}
        </div>
      )}
      {mode && <PaymentForm mode={mode} debt={debt} onCancel={() => setMode(null)} onSave={savePayment} />}

      <div className="section-label">История</div>
      {q.loading && <div className="spinner" />}
      {q.error && <div className="muted" style={{ fontSize:14 }}>Не удалось загрузить. <button className="link" onClick={q.reload}>Повторить</button></div>}
      {q.data && (
        <div className="group">
          {events.slice(0, 80).map((e, i) => (
            <div key={i} className="row" style={{ minHeight:44, padding:'10px 8px 10px 14px' }}>
              <div className="row-main">
                <div style={{ fontSize:14 }}>{e.label}</div>
                <div className="row-sub">{dateShort(e.date)}</div>
              </div>
              <span className={'row-value ' + (e.amount > 0 ? 'pos' : '')}>{e.amount > 0 ? '+' : '−'}{fmtMoney(Math.abs(e.amount))}</span>
              {e.p && canDelete(e.p) ? <button className="icon-btn" onClick={() => removePayment(e.p.id)} aria-label="Удалить"><X size={16} strokeWidth={1.5} /></button> : <span style={{ width:36 }} />}
            </div>
          ))}
          {events.length === 0 && <div className="row muted">Пока пусто</div>}
        </div>
      )}
    </Sheet>
  )
}

function PaymentForm({ mode, debt, onCancel, onSave }) {
  const [amount, setAmount] = useState(mode === 'pay' && debt > 0 ? String(Math.round(debt)) : '')
  const [method, setMethod] = useState('Наличка')
  const [date, setDate] = useState(todayStr())
  const [note, setNote] = useState('')
  const [sign, setSign] = useState(-1) // поправка: −1 добавить долг, +1 списать
  const n = Math.max(0, parseFloat(amount) || 0)

  return (
    <div className="card" style={{ marginBottom:8, background:'var(--surface-2)' }}>
      <div className="form-grid">
        {mode === 'adjust' && (
          <>
            <div className="muted" style={{ fontSize:14 }}>Если долг в приложении не совпадает с настоящим — например, магазин был должен ещё до приложения.</div>
            <Segmented value={sign} onChange={setSign} options={[{ value:-1, label:'Добавить долг' }, { value:1, label:'Списать долг' }]} />
          </>
        )}
        <div className="form-grid cols-2">
          <label className="field"><span className="field-label">Сумма, ₸</span>
            <input className="input big" type="number" inputMode="numeric" value={amount} autoFocus onChange={e => setAmount(e.target.value.replace('-', ''))} /></label>
          <label className="field"><span className="field-label">Дата</span>
            <input className="input" type="date" value={date} max={todayStr()} onChange={e => setDate(e.target.value > todayStr() ? todayStr() : e.target.value)} /></label>
        </div>
        {mode === 'pay' && <Segmented value={method} onChange={setMethod} options={[{ value:'Наличка', label:'Наличными' }, { value:'Каспи', label:'Каспи' }]} />}
        <input className="input" placeholder="Комментарий, если нужно" value={note} onChange={e => setNote(e.target.value)} />
        {mode === 'pay' && n > 0 && <KV label={debt - n >= -0.5 ? 'Останется долг' : 'Переплата'} value={fmtMoney(Math.abs(debt - n))} valueClass={debt - n > 0.5 ? 'accent' : ''} />}
        <div className="btn-row">
          <button className="btn btn-secondary" onClick={onCancel}>Отмена</button>
          <button className="btn btn-primary" disabled={n <= 0}
            onClick={() => onSave(mode === 'pay'
              ? { amount: n, method, date, note, kind: 'extra' }
              : { amount: n * sign, method: 'Поправка', date, note, kind: 'adjust' })}>Сохранить</button>
        </div>
      </div>
    </div>
  )
}
