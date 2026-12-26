import { useState } from 'react'
import { Plus, ChevronRight, X, PackagePlus, Scale } from 'lucide-react'
import { supabase, must, fetchAll } from '../supabase'
import { Loading, ErrorBox, useLoad, KV, Stat, Segmented, Sheet } from '../ui'
import { todayStr, fmtMoney, dateShort, daysBetween } from '../utils'

const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null }
const fmtQty = q => { const n = Math.round(Number(q) * 1000) / 1000; return String(n).replace('.', ',') }

// Склад: остатки, приход (сразу или в долг), долги поставщикам, нормы «на 1 мешок»
export default function WarehouseView() {
  const [sheet, setSheet] = useState(null)
  const q = useLoad(async () => {
    const [materials, moves, debts, pays, salary, bakedDays] = await Promise.all([
      must(supabase.from('materials').select('*').order('sort_order')),
      fetchAll(() => supabase.from('stock_moves').select('*').order('date', { ascending: false }).order('created_at', { ascending: false })),
      must(supabase.rpc('supplier_debts')),
      fetchAll(() => supabase.from('supplier_payments').select('*').order('date', { ascending: false })),
      fetchAll(() => supabase.from('days').select('date,expenses!inner(amount,category)').eq('expenses.category', '👷 Зарплата')),
      fetchAll(() => supabase.from('days').select('date,baked')),
    ])
    return { materials, moves, debts, pays, salary, bakedDays }
  }, [])

  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />
  if (!q.data) return <Loading />
  const { materials, moves, debts, pays, salary, bakedDays } = q.data
  const close = changed => { setSheet(null); if (changed) q.reload() }

  // остатки
  const onHand = {}
  moves.forEach(m => { onHand[m.material_id] = (onHand[m.material_id] || 0) + (m.kind === 'use' ? -1 : 1) * Number(m.qty) })
  const avgPrice = id => {
    const ins = moves.filter(m => m.material_id === id && (m.kind === 'in' || m.kind === 'start') && Number(m.price) > 0)
    const qty = ins.reduce((a, m) => a + Number(m.qty), 0)
    return qty ? ins.reduce((a, m) => a + Number(m.qty) * Number(m.price), 0) / qty : Number(materials.find(x => x.id === id)?.price_per_unit) || 0
  }
  const tracked = materials.filter(m => m.track)
  const others = materials.filter(m => !m.track && moves.some(x => x.material_id === m.id))
  const flour = tracked[0]

  // сколько в среднем закрываем в день (за последние 14 дней работы)
  const uses = flour ? moves.filter(m => m.material_id === flour.id && m.kind === 'use') : []
  const lastUses = uses.slice(0, 14)
  const perDay = lastUses.length ? lastUses.reduce((a, m) => a + Number(m.qty), 0) / lastUses.length : 0
  const flourLeft = flour ? onHand[flour.id] || 0 : 0

  // нормы: всё, что ушло с первого закрытого мешка, делим на закрытые мешки
  const since = uses.length ? uses[uses.length - 1].date : null
  const bags = uses.reduce((a, m) => a + Number(m.qty), 0)
  const days = since ? daysBetween(since, todayStr()) + 1 : 0
  const bakedSince = since ? bakedDays.filter(d => d.date >= since).reduce((a, d) => a + (Number(d.baked) || 0), 0) : 0
  const salarySince = since ? salary.filter(d => d.date >= since).reduce((a, d) => a + d.expenses.reduce((x, e) => x + (Number(e.amount) || 0), 0), 0) : 0
  const norms = since && bags > 0 ? materials.filter(m => !m.track && !(Number(m.per_bag) > 0)).map(m => {
    const qty = moves.filter(x => x.material_id === m.id && x.kind === 'in' && x.date >= since).reduce((a, x) => a + Number(x.qty), 0)
    return qty > 0 ? { m, perBag: qty / bags } : null
  }).filter(Boolean) : []

  const supplierDebt = debts.reduce((a, d) => a + Math.max(0, Number(d.debt) || 0), 0)
  const suppliers = [...new Set(debts.map(d => d.supplier).concat(moves.map(m => m.supplier).filter(Boolean)))]

  return (
    <div className="page">
      <div className="topbar"><div className="title">Склад</div></div>

      {flour ? (
        <div style={{ padding:'20px 0 4px' }}>
          <div className="muted" style={{ fontSize:14 }}>{flour.name} на складе</div>
          <div className={'hero-number ' + (flourLeft <= 0 ? 'neg' : '')} style={{ marginTop:4 }}>{fmtQty(flourLeft)} <span style={{ fontSize:20 }}>{flour.unit}</span></div>
          <div className="muted" style={{ fontSize:14, marginTop:4 }}>
            {perDay > 0 && flourLeft > 0 ? `В среднем ${fmtQty(Math.round(perDay * 10) / 10)} в день — хватит примерно на ${Math.floor(flourLeft / perDay)} дн.` : 'Закрытые мешки вносятся во вкладке «День» → «Расходы»'}
          </div>
        </div>
      ) : (
        <div className="notice" style={{ marginTop:16, display:'block' }}>Отметь в «Ещё» → «Расходы» у муки «Списывать по расходу», чтобы считать мешки.</div>
      )}

      <div className="btn-row" style={{ marginTop:16 }}>
        <button className="btn btn-primary" onClick={() => setSheet({ type:'in' })}><PackagePlus size={18} /> Приход</button>
        <button className="btn btn-secondary" onClick={() => setSheet({ type:'count' })}><Scale size={18} /> Пересчитать</button>
      </div>

      <div className="section-label">Остатки</div>
      <div className="group">
        {[...tracked, ...others].map(m => (
          <div key={m.id} className="row">
            <div className="row-main"><div className="row-title">{m.name}</div><div className="row-sub">в среднем по {fmtMoney(avgPrice(m.id))} за {m.unit}{m.track ? ' · списывается по расходу' : ' · в расходы при покупке'}</div></div>
            <span className={'row-value ' + ((onHand[m.id] || 0) <= 0 && m.track ? 'neg' : '')}>{fmtQty(onHand[m.id] || 0)} {m.unit}</span>
          </div>
        ))}
        {!tracked.length && !others.length && <div className="row muted">Пока пусто. Нажми «Приход» и внеси, что сейчас есть.</div>}
      </div>

      <div className="section-label"><span>Долг поставщикам</span><span className="num">{fmtMoney(supplierDebt)}</span></div>
      <div className="group">
        {debts.map(d => (
          <button key={d.supplier} className="row" onClick={() => setSheet({ type:'supplier', supplier: d })}>
            <div className="row-main"><div className="row-title">{d.supplier}</div><div className="row-sub">взял на {fmtMoney(d.bought)} · отдал {fmtMoney(d.paid)}</div></div>
            <span className={'row-value ' + (Number(d.debt) > 0.5 ? 'accent' : Number(d.debt) < -0.5 ? 'pos' : 'faint')}>{Number(d.debt) < -0.5 ? `+${fmtMoney(-d.debt)}` : fmtMoney(Math.max(0, d.debt))}</span>
            <ChevronRight size={18} className="faint" />
          </button>
        ))}
        {!debts.length && <div className="row muted">Долгов нет</div>}
        <button className="row link" style={{ padding:'12px 16px', justifyContent:'flex-start' }} onClick={() => setSheet({ type:'olddebt' })}>
          <span style={{ display:'inline-flex', gap:8, alignItems:'center' }}><Plus size={18} /> Старый долг (был до приложения)</span></button>
      </div>

      <div className="section-label">На 1 {flour?.unit || 'мешок'} уходит</div>
      <div className="card">
        {materials.filter(m => Number(m.per_bag) > 0).length > 0 && <>
          <div className="field-label">Ставится само при закрытии</div>
          {materials.filter(m => Number(m.per_bag) > 0).map(m => <KV key={m.id} label={m.name} value={fmtMoney(Number(m.per_bag) * Number(m.price_per_unit))} />)}
          <div style={{ height:8 }} />
        </>}
        {!since ? <div className="muted" style={{ fontSize:14 }}>Начни отмечать закрытые мешки во вкладке «День» и вносить приход сюда. Через пару недель здесь появятся нормы: сколько лепёшек выходит с мешка и сколько уходит яиц, дрожжей, зарплаты.</div> : <>
          <div className="muted" style={{ fontSize:13, marginBottom:8 }}>Собираем данные: {days} дн., закрыто {fmtQty(bags)} {flour.unit}{days < 14 ? ' — пока мало, цифры приблизительные' : ''}</div>
          {bakedSince > 0 && <KV label="Лепёшек с одного" value={`${Math.round(bakedSince / bags)} шт`} />}
          <KV label={flour.name} value={fmtMoney(avgPrice(flour.id))} />
          {salarySince > 0 && <KV label="Зарплата (вся)" value={fmtMoney(salarySince / bags)} />}
          {norms.map(n => <KV key={n.m.id} label={n.m.name} value={`${fmtQty(Math.round(n.perBag * 100) / 100)} ${n.m.unit} · ${fmtMoney(n.perBag * avgPrice(n.m.id))}`} />)}
        </>}
      </div>

      <div className="section-label">Движения</div>
      <div className="group">
        {[...moves.map(m => ({ ...m, t: 'move' })), ...pays.map(p => ({ ...p, t: 'pay' }))]
          .sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at).localeCompare(String(a.created_at))).slice(0, 60)
          .map(x => <MoveRow key={x.t + x.id} x={x} materials={materials} onChanged={q.reload} />)}
        {!moves.length && !pays.length && <div className="row muted">Пока пусто</div>}
      </div>

      {sheet?.type === 'in' && <InSheet materials={materials.filter(m => m.category !== '👷 Зарплата')} suppliers={suppliers} avgPrice={avgPrice} onClose={close} />}
      {sheet?.type === 'count' && <CountSheet materials={materials.filter(m => m.track || onHand[m.id])} onHand={onHand} onClose={close} />}
      {sheet?.type === 'olddebt' && <OldDebtSheet suppliers={suppliers} onClose={close} />}
      {sheet?.type === 'supplier' && <SupplierSheet d={sheet.supplier} moves={moves} pays={pays} materials={materials} onClose={close} />}
    </div>
  )
}

function MoveRow({ x, materials, onChanged }) {
  const m = materials.find(z => z.id === x.material_id)
  let title, sub, val
  if (x.t === 'pay' && x.kind === 'debt') { title = `Старый долг: ${x.supplier}`; sub = x.note || ''; val = '+' + fmtMoney(x.amount) }
  else if (x.t === 'pay') { title = `Оплата: ${x.supplier}`; sub = x.method === 'Каспи' ? 'Каспи' : 'наличными'; val = '−' + fmtMoney(x.amount) }
  else if (x.kind === 'in') { title = `Приход: ${m?.name}`; sub = [x.supplier, `${fmtQty(x.qty)} × ${fmtMoney(x.price)}`, Number(x.paid) < Number(x.qty) * Number(x.price) - 0.5 ? `в долг ${fmtMoney(Number(x.qty) * Number(x.price) - Number(x.paid))}` : null].filter(Boolean).join(' · '); val = '+' + fmtQty(x.qty) + ' ' + (m?.unit || '') }
  else if (x.kind === 'use') { title = `Закрыли: ${m?.name}`; sub = 'со вкладки «День»'; val = '−' + fmtQty(x.qty) + ' ' + (m?.unit || '') }
  else if (x.kind === 'start') { title = `Начальный остаток: ${m?.name}`; sub = ''; val = fmtQty(x.qty) + ' ' + (m?.unit || '') }
  else { title = `Пересчёт: ${m?.name}`; sub = x.note || ''; val = (Number(x.qty) > 0 ? '+' : '') + fmtQty(x.qty) + ' ' + (m?.unit || '') }
  async function remove() {
    if (!confirm('Удалить эту запись?' + (x.kind === 'use' || x.kind === 'in' ? ' Расход дня тоже уберётся.' : ''))) return
    const { error } = await supabase.from(x.t === 'pay' ? 'supplier_payments' : 'stock_moves').delete().eq('id', x.id)
    if (error) return alert('Не удалилось: ' + error.message)
    onChanged()
  }
  return (
    <div className="row" style={{ padding:'10px 8px 10px 14px' }}>
      <div className="row-main"><div className="row-title">{title}</div><div className="row-sub">{dateShort(x.date)}{sub ? ' · ' + sub : ''}</div></div>
      <span className="row-value">{val}</span>
      <button className="icon-btn" onClick={remove} aria-label="Удалить"><X size={16} strokeWidth={1.5} /></button>
    </div>
  )
}

function Err({ text }) { return text ? <div className="neg" style={{ fontSize:14, marginTop:12 }}>{text}</div> : null }

function InSheet({ materials, suppliers, avgPrice, onClose }) {
  const first = materials.find(m => m.track) || materials[0]
  const [f, setF] = useState({ material: first?.id || '', qty: '', price: first ? String(Math.round(avgPrice(first.id)) || '') : '', supplier: '', pay: 'all', paid: '', date: todayStr(), start: false })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const m = materials.find(x => x.id === f.material)
  const qty = num(f.qty) || 0, price = num(f.price) || 0, total = qty * price
  const paid = f.pay === 'all' ? total : f.pay === 'none' ? 0 : Math.min(total, Math.max(0, num(f.paid) || 0))
  async function save() {
    if (!m) return setErr('Выбери, что пришло')
    if (!(qty > 0)) return setErr('Сколько пришло — больше нуля')
    if (price < 0) return setErr('Цена не может быть меньше нуля')
    setBusy(true)
    const { error } = await supabase.from('stock_moves').insert({
      material_id: m.id, date: f.date, kind: f.start ? 'start' : 'in', qty, price,
      supplier: f.start ? null : f.supplier.trim() || null, paid: f.start ? 0 : paid,
    })
    setBusy(false)
    if (error) return setErr('Не сохранилось: ' + error.message)
    onClose(true)
  }
  return (
    <Sheet title={f.start ? 'Что сейчас есть на складе' : 'Приход на склад'} onClose={() => onClose(false)}
      actions={<><button className="btn btn-secondary" onClick={() => onClose(false)}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>Сохранить</button></>}>
      <div className="form-grid">
        <Segmented value={f.start} onChange={v => setF({ ...f, start: v })} options={[{ value:false, label:'Купил' }, { value:true, label:'Уже было' }]} />
        <label className="field"><span className="field-label">Что</span>
          <select className="select" value={f.material} onChange={e => { const mm = materials.find(x => x.id === e.target.value); setF({ ...f, material: e.target.value, price: mm ? String(Math.round(avgPrice(mm.id)) || '') : '' }) }}>
            {materials.map(x => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}
          </select></label>
        <div className="form-grid cols-2">
          <label className="field"><span className="field-label">Сколько, {m?.unit}</span>
            <input className="input big" inputMode="decimal" value={f.qty} placeholder="0" onChange={e => setF({ ...f, qty: e.target.value })} /></label>
          <label className="field"><span className="field-label">Цена за {m?.unit}, ₸</span>
            <input className="input big" inputMode="decimal" value={f.price} placeholder="0" onChange={e => setF({ ...f, price: e.target.value })} /></label>
        </div>
        {total > 0 && <KV label="Сумма" value={fmtMoney(total)} className="total" />}
        {!f.start && <>
          <label className="field"><span className="field-label">У кого</span>
            <input className="input" list="suppliers" value={f.supplier} placeholder="Например, Мукомол" onChange={e => setF({ ...f, supplier: e.target.value })} />
            <datalist id="suppliers">{suppliers.map(s => <option key={s} value={s} />)}</datalist></label>
          <div className="field"><span className="field-label">Оплата</span>
            <Segmented value={f.pay} onChange={v => setF({ ...f, pay: v })} options={[{ value:'all', label:'Сразу' }, { value:'none', label:'В долг' }, { value:'part', label:'Часть' }]} /></div>
          {f.pay === 'part' && <label className="field"><span className="field-label">Сколько заплатил сразу, ₸</span>
            <input className="input" inputMode="decimal" value={f.paid} onChange={e => setF({ ...f, paid: e.target.value })} /></label>}
          {total - paid > 0.5 && <div className="accent" style={{ fontSize:14 }}>В долг: {fmtMoney(total - paid)}</div>}
          {m && !m.track && <div className="faint" style={{ fontSize:13 }}>Сумма сама попадёт в расходы этого дня как «надолго» — растянется до следующей такой же покупки.</div>}
          {m?.track && <div className="faint" style={{ fontSize:13 }}>В расходы пойдёт не сейчас, а когда закроешь мешки во вкладке «День».</div>}
        </>}
        <label className="field"><span className="field-label">Дата</span>
          <input className="input" type="date" value={f.date} max={todayStr()} onChange={e => setF({ ...f, date: e.target.value > todayStr() ? todayStr() : e.target.value })} /></label>
      </div>
      <Err text={err} />
    </Sheet>
  )
}

function CountSheet({ materials, onHand, onClose }) {
  const [vals, setVals] = useState({})
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  async function save() {
    const rows = materials.map(m => {
      const v = num(vals[m.id]); if (v === null || v < 0) return null
      const diff = v - (onHand[m.id] || 0)
      return Math.abs(diff) > 0.0005 ? { material_id: m.id, kind: 'adjust', qty: Math.round(diff * 1000) / 1000, date: todayStr(), note: `пересчитал: ${fmtQty(v)}` } : null
    }).filter(Boolean)
    if (!rows.length) return onClose(false)
    setBusy(true)
    const { error } = await supabase.from('stock_moves').insert(rows)
    setBusy(false)
    if (error) return setErr('Не сохранилось: ' + error.message)
    onClose(true)
  }
  return (
    <Sheet title="Пересчитать склад" subtitle="Впиши, сколько есть на самом деле. Разница запишется поправкой" onClose={() => onClose(false)}
      actions={<><button className="btn btn-secondary" onClick={() => onClose(false)}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>Сохранить</button></>}>
      <div className="group">
        {materials.map(m => (
          <div key={m.id} className="row" style={{ gap:12 }}>
            <div className="row-main"><div className="row-title">{m.name}</div><div className="row-sub">по приложению: {fmtQty(onHand[m.id] || 0)} {m.unit}</div></div>
            <input className="input" style={{ width:96, textAlign:'right' }} inputMode="decimal" placeholder={fmtQty(onHand[m.id] || 0)} value={vals[m.id] ?? ''} onChange={e => setVals({ ...vals, [m.id]: e.target.value })} />
          </div>
        ))}
      </div>
      <Err text={err} />
    </Sheet>
  )
}

function SupplierSheet({ d, moves, pays, materials, onClose }) {
  const debt = Math.max(0, Number(d.debt) || 0)
  const [amount, setAmount] = useState(debt ? String(Math.round(debt)) : '')
  const [method, setMethod] = useState('Наличка')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const n = Math.max(0, num(amount) || 0)
  const name = d.supplier === 'Без поставщика' ? null : d.supplier
  const hist = [
    ...moves.filter(m => m.kind === 'in' && (m.supplier || null) === name).map(m => ({ date: m.date, label: `${materials.find(x => x.id === m.material_id)?.name} ${fmtQty(m.qty)} × ${fmtMoney(m.price)}`, v: -(Number(m.qty) * Number(m.price) - Number(m.paid)), paidNow: Number(m.paid) })),
    ...pays.filter(p => p.supplier === d.supplier).map(p => p.kind === 'debt'
      ? ({ date: p.date, label: `Старый долг${p.note ? ': ' + p.note : ''}`, v: -Number(p.amount) })
      : ({ date: p.date, label: `Оплата ${p.method === 'Каспи' ? 'Каспи' : 'наличными'}`, v: Number(p.amount) })),
  ].sort((a, b) => b.date.localeCompare(a.date))
  async function save() {
    setBusy(true)
    const { error } = await supabase.from('supplier_payments').insert({ supplier: d.supplier, amount: n, method, date: todayStr() })
    setBusy(false)
    if (error) return setErr('Не сохранилось: ' + error.message)
    onClose(true)
  }
  return (
    <Sheet title={d.supplier} subtitle={debt > 0.5 ? `Ты должен ${fmtMoney(debt)}` : 'Долга нет'} onClose={() => onClose(false)}
      actions={<><button className="btn btn-secondary" onClick={() => onClose(false)}>Отмена</button><button className="btn btn-primary" disabled={busy || n <= 0} onClick={save}>Отдал {n ? fmtMoney(n) : ''}</button></>}>
      <div className="form-grid">
        <label className="field"><span className="field-label">Сколько отдал, ₸</span>
          <input className="input big" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <Segmented value={method} onChange={setMethod} options={[{ value:'Наличка', label:'Наличными' }, { value:'Каспи', label:'Каспи' }]} />
        {n > 0 && <KV label={debt - n >= -0.5 ? 'Останется долг' : 'Переплата'} value={fmtMoney(Math.abs(debt - n))} valueClass={debt - n > 0.5 ? 'accent' : ''} />}
      </div>
      <Err text={err} />
      <div className="section-label">История</div>
      <div className="group">
        {hist.map((h, i) => (
          <div key={i} className="row" style={{ padding:'10px 14px' }}>
            <div className="row-main"><div style={{ fontSize:14 }}>{h.label}</div><div className="row-sub">{dateShort(h.date)}{h.paidNow ? ` · сразу отдал ${fmtMoney(h.paidNow)}` : ''}</div></div>
            <span className={'row-value ' + (h.v > 0 ? 'pos' : '')}>{h.v > 0 ? '+' : h.v < 0 ? '−' : ''}{fmtMoney(Math.abs(h.v))}</span>
          </div>
        ))}
        {!hist.length && <div className="row muted">Пусто</div>}
      </div>
    </Sheet>
  )
}

// Долг поставщику, который был ещё до приложения: склад не меняется, только долг
function OldDebtSheet({ suppliers, onClose }) {
  const [f, setF] = useState({ supplier: '', bags: '', price: '', amount: '' })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const bags = num(f.bags) || 0, price = num(f.price) || 0
  const amount = f.amount !== '' ? Math.max(0, num(f.amount) || 0) : bags * price
  async function save() {
    if (!f.supplier.trim()) return setErr('У кого брал?')
    if (!(amount > 0)) return setErr('Сумма долга — больше нуля')
    setBusy(true)
    const note = bags > 0 ? `${fmtQty(bags)} мешков${price ? ' по ' + fmtMoney(price) : ''}` : null
    const { error } = await supabase.from('supplier_payments').insert({ supplier: f.supplier.trim(), amount, kind: 'debt', date: todayStr(), note })
    setBusy(false)
    if (error) return setErr('Не сохранилось: ' + error.message)
    onClose(true)
  }
  return (
    <Sheet title="Старый долг поставщику" subtitle="Склад не меняется — только сколько ты должен" onClose={() => onClose(false)}
      actions={<><button className="btn btn-secondary" onClick={() => onClose(false)}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>Сохранить</button></>}>
      <div className="form-grid">
        <label className="field"><span className="field-label">У кого</span>
          <input className="input" list="suppliers2" value={f.supplier} placeholder="Например, Мукомол" onChange={e => setF({ ...f, supplier: e.target.value })} />
          <datalist id="suppliers2">{suppliers.map(s => <option key={s} value={s} />)}</datalist></label>
        <div className="form-grid cols-2">
          <label className="field"><span className="field-label">Мешков в долг</span>
            <input className="input" inputMode="decimal" value={f.bags} placeholder="0" onChange={e => setF({ ...f, bags: e.target.value, amount: '' })} /></label>
          <label className="field"><span className="field-label">По цене, ₸</span>
            <input className="input" inputMode="decimal" value={f.price} placeholder="10500" onChange={e => setF({ ...f, price: e.target.value, amount: '' })} /></label>
        </div>
        <label className="field"><span className="field-label">Или сразу сумма долга, ₸</span>
          <input className="input big" inputMode="decimal" value={f.amount !== '' ? f.amount : amount ? String(amount) : ''} placeholder="0" onChange={e => setF({ ...f, amount: e.target.value })} /></label>
        <div className="faint" style={{ fontSize:13 }}>Мешки, которые сейчас лежат на складе, внеси отдельно: «Приход» → «Уже было».</div>
      </div>
      <Err text={err} />
    </Sheet>
  )
}
