import { useState } from 'react'
import { ChevronRight, ChevronDown, X, MessageCircle, Banknote } from 'lucide-react'
import { supabase, must } from '../supabase'
import { useAuth } from '../auth'
import { Loading, ErrorBox, useLoad, KV, Chips, Segmented, Sheet } from '../ui'
import { todayStr, fmtMoney, fmtDate, dateShort, daysBetween, saleValue, salePaid } from '../utils'

const LATE_DAYS = 3
const plural = n => n % 10 === 1 && n % 100 !== 11 ? 'магазин' : [2,3,4].includes(n % 10) && ![12,13,14].includes(n % 100) ? 'магазина' : 'магазинов'
// номер для WhatsApp: 8 707… → 7707…
export function waPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '')
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1)
  if (d.length === 10) d = '7' + d
  return d.length >= 11 ? d : null
}
const ageText = n => n === 0 ? 'сегодня' : n === 1 ? '1 день' : n < 5 ? `${n} дня` : `${n} дней`

export default function DebtsView() {
  const { isOwner, profile } = useAuth()
  const [who, setWho] = useState('all')
  const [openShop, setOpenShop] = useState(null)
  const [showZero, setShowZero] = useState(false)

  const q = useLoad(async () => {
    const [shops, balances, staff, cash] = await Promise.all([
      must(supabase.from('shops').select('*').order('sort_order')),
      must(supabase.rpc('shop_balances')),
      must(supabase.from('profiles').select('id,name,role').order('created_at')),
      supabase.rpc('courier_cash').then(r => r.error ? [] : r.data),   // до обновления базы функции может не быть
    ])
    return { shops, balances, staff, cash }
  }, [])

  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />
  if (q.loading) return <Loading />

  const { shops, balances, staff, cash } = q.data
  const couriers = staff.filter(p => p.role === 'courier')
  const bal = Object.fromEntries(balances.map(b => [b.shop_id, b]))
  let list = isOwner ? shops : shops.filter(s => s.courier_id === profile.id)
  if (isOwner && who !== 'all') list = list.filter(s => who === 'mine' ? !s.courier_id : s.courier_id === who)

  const rows = list.map(s => ({ shop: s, ...(bal[s.id] || {}), debt: Number(bal[s.id]?.debt) || 0 }))
    .filter(r => !r.shop.archived || Math.abs(r.debt) > 0.5)
  const today = todayStr()
  rows.forEach(r => { r.age = r.debt_since ? daysBetween(r.debt_since, today) : 0; r.late = r.debt > 0.5 && r.age >= LATE_DAYS })
  // сначала давние долги, потом по сумме
  const debtors = rows.filter(r => r.debt > 0.5).sort((a, b) => (b.late - a.late) || b.debt - a.debt)
  const lateCount = debtors.filter(r => r.late).length
  const overpaid = rows.filter(r => r.debt < -0.5)
  const zero = rows.filter(r => Math.abs(r.debt) <= 0.5)
  const total = debtors.reduce((a, r) => a + r.debt, 0)

  return (
    <div className="page">
      {openShop && <ShopLedger shop={openShop} balance={bal[openShop.id]} isOwner={isOwner} me={profile.id}
        onClose={changed => { setOpenShop(null); if (changed) q.reload() }} />}

      <div style={{ padding:'20px 0 4px' }}>
        <div className="muted" style={{ fontSize:14 }}>Магазины должны</div>
        <div className="hero-number" style={{ marginTop:4 }}>{fmtMoney(total)}</div>
        <div className="muted" style={{ fontSize:14, marginTop:4 }}>
          {debtors.length ? `${debtors.length} ${plural(debtors.length)} с долгом` : 'Долгов нет'}
          {lateCount > 0 && <span className="neg"> · {lateCount} дольше {LATE_DAYS} дней</span>}
        </div>
      </div>

      <CashSection cash={cash} isOwner={isOwner} onChanged={q.reload} />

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
              const age = r.age
              const courier = couriers.find(c => c.id === r.shop.courier_id)
              return (
                <button key={r.shop.id} className="row" onClick={() => setOpenShop(r.shop)}>
                  <div className="row-main">
                    <div className="row-title">{r.shop.name}{r.shop.archived ? ' · в архиве' : ''}</div>
                    <div className="row-sub">
                      {r.debt_since && <span className={r.late ? 'neg' : ''}>с {dateShort(r.debt_since)}, {ageText(age)}</span>}
                      {isOwner && courier ? ` · ${courier.name}` : ''}
                    </div>
                  </div>
                  <span className={'row-value ' + (r.late ? 'neg' : '')}>{fmtMoney(r.debt)}</span>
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
    q.data.payments.filter(p => Number(p.amount)).forEach(p => events.push({
      date: p.date, order: 2, p,
      label: p.carried_since ? p.note : p.kind === 'adjust' ? `Поправка${p.note ? ': ' + p.note : ''}` : `Оплата долга, ${p.method === 'Каспи' ? 'Каспи' : 'наличными'}${p.note ? ' · ' + p.note : ''}`,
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
      {!mode && debt > 0.5 && (() => {
        const list = (Array.isArray(shop.contacts) && shop.contacts.length ? shop.contacts : shop.phone ? [{ name:'', phone: shop.phone }] : [])
          .map(c => ({ ...c, wa: waPhone(c.phone) })).filter(c => c.wa)
        const text = encodeURIComponent(`Здравствуйте! Напоминаю про оплату за лепёшки: ${fmtMoney(debt)}${balance?.debt_since ? ` (с ${dateShort(balance.debt_since)})` : ''}. Спасибо!`)
        if (!list.length) return isOwner ? <div className="faint" style={{ fontSize:13, margin:'0 4px 8px' }}>Добавь телефоны продавцов в настройках магазина — появится кнопка напоминания в WhatsApp</div> : null
        return (
          <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginBottom:8 }}>
            {list.map((c, i) => (
              <a key={i} className="btn btn-secondary" style={{ flex:'1 1 45%' }} target="_blank" rel="noreferrer" href={`https://wa.me/${c.wa}?text=${text}`}>
                <MessageCircle size={18} /> {list.length === 1 ? 'Напомнить в WhatsApp' : (c.name || c.phone)}
              </a>
            ))}
          </div>
        )
      })()}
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

// ── Наличные у развозчиков: собрали − сдали ──────────────────────────
function CashSection({ cash, isOwner, onChanged }) {
  const [open, setOpen] = useState(null)
  if (!cash?.length) return null
  if (!isOwner) {
    const c = cash[0]
    return (
      <>
        <div className="section-label">Наличные у тебя</div>
        <div className="card">
          <div className="hero-number" style={{ fontSize:28 }}>{fmtMoney(c.on_hand)}</div>
          <div className="muted" style={{ fontSize:14, marginTop:4 }}>
            {Number(c.on_hand) > 0.5 ? 'Нужно сдать владельцу' : 'Всё сдано'}{c.last_handover ? ` · последняя сдача ${dateShort(c.last_handover)}` : ''}
          </div>
          {Number(c.kaspi) > 0 && <div className="faint" style={{ fontSize:13, marginTop:8 }}>Каспи от твоих магазинов: {fmtMoney(c.kaspi)} — сразу у владельца</div>}
        </div>
      </>
    )
  }
  return (
    <>
      {open && <HandoverSheet c={open} onClose={ch => { setOpen(null); if (ch) onChanged() }} />}
      <div className="section-label">Наличные у развозчиков</div>
      <div className="group">
        {cash.map(c => (
          <button key={c.courier_id} className="row" onClick={() => setOpen(c)}>
            <div className="row-main">
              <div className="row-title">{c.name}</div>
              <div className="row-sub">{c.last_handover ? `сдал ${dateShort(c.last_handover)}` : 'ещё не сдавал'}</div>
            </div>
            <span className={'row-value ' + (Number(c.on_hand) > 0.5 ? 'accent' : 'faint')}>{fmtMoney(c.on_hand)}</span>
            <ChevronRight size={18} strokeWidth={1.5} className="chev" />
          </button>
        ))}
      </div>
    </>
  )
}

function HandoverSheet({ c, onClose }) {
  const onHand = Math.max(0, Number(c.on_hand) || 0)
  const [amount, setAmount] = useState(onHand ? String(Math.round(onHand)) : '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const n = Math.max(0, parseFloat(amount) || 0)
  const h = useLoad(() => must(supabase.from('handovers').select('*').eq('courier_id', c.courier_id).order('created_at', { ascending:false }).limit(30)), [c.courier_id])
  async function save() {
    setBusy(true)
    const { error } = await supabase.from('handovers').insert({ courier_id: c.courier_id, amount: n, date: todayStr(), note: note || null })
    setBusy(false)
    if (error) return alert('Не сохранилось: ' + error.message)
    onClose(true)
  }
  async function remove(id) {
    if (!confirm('Удалить эту запись о сдаче?')) return
    const { error } = await supabase.from('handovers').delete().eq('id', id)
    if (error) return alert('Не удалилось: ' + error.message)
    onClose(true)
  }
  return (
    <Sheet title={c.name} subtitle={`Наличных на руках: ${fmtMoney(onHand)}`} onClose={() => onClose(false)}
      actions={<div className="btn-row"><button className="btn btn-secondary" onClick={() => onClose(false)}>Отмена</button>
        <button className="btn btn-primary" disabled={busy || n <= 0} onClick={save}><Banknote size={18} /> Принял {n ? fmtMoney(n) : ''}</button></div>}>
      <KV label="Собрал наличными" value={fmtMoney(c.cash)} />
      <KV label="Уже сдал" value={fmtMoney(c.handed)} />
      {Number(c.kaspi) > 0 && <KV label="Каспи (сразу у тебя)" value={fmtMoney(c.kaspi)} />}
      <div className="form-grid" style={{ marginTop:12 }}>
        <label className="field"><span className="field-label">Сколько отдал сейчас, ₸</span>
          <input className="input big" type="number" inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value.replace('-', ''))} /></label>
        {n > 0 && Math.abs(onHand - n) > 0.5 && <div className={onHand - n > 0 ? 'accent' : 'neg'} style={{ fontSize:14 }}>
          {onHand - n > 0 ? `Останется у него ${fmtMoney(onHand - n)}` : `Отдал больше на ${fmtMoney(n - onHand)} — проверь`}</div>}
        <input className="input" placeholder="Комментарий, если нужно" value={note} onChange={e => setNote(e.target.value)} />
      </div>
      {h.data?.length > 0 && (
        <>
          <div className="section-label">Сдачи</div>
          <div className="group">
            {h.data.map(x => (
              <div key={x.id} className="row" style={{ padding:'10px 8px 10px 14px' }}>
                <div className="row-main"><div>{fmtMoney(x.amount)}</div><div className="row-sub">{dateShort(x.date)}{x.note ? ' · ' + x.note : ''}</div></div>
                <button className="icon-btn" onClick={() => remove(x.id)} aria-label="Удалить"><X size={16} strokeWidth={1.5} /></button>
              </div>
            ))}
          </div>
        </>
      )}
    </Sheet>
  )
}
