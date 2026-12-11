import { useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { supabase, fetchAll } from '../supabase'
import { Loading, ErrorBox, useLoad, KV, Stat } from '../ui'
import { fmtMoney, fmtMonthLabel, calcDayStats, dayRemaining, dateHeader, CATS, CAT_LABEL, expensesByCat } from '../utils'

export default function HistoryView() {
  const [openDay, setOpenDay] = useState(null)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const q = useLoad(async () => {
    const [days, shops] = await Promise.all([
      fetchAll(() => supabase.from('days').select(`
        id, date, baked,
        sales ( id, shop_id, quantity, price, returns, bonus, paid_cash, paid_kaspi ),
        expenses ( id, amount, name, category )
      `).order('date', { ascending: false })),
      fetchAll(() => supabase.from('shops').select('id,name').order('sort_order')),
    ])
    return { days, shops }
  }, [])

  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />
  if (q.loading || !q.data) return <Loading />
  const { days, shops } = q.data
  const filtered = days.filter(d => (!dateFrom || d.date >= dateFrom) && (!dateTo || d.date <= dateTo))
  const byMonth = {}
  filtered.forEach(d => { (byMonth[d.date.slice(0, 7)] ||= []).push(d) })

  return (
    <div className="page">
      <div className="topbar">
        <div className="title">История</div>
        <div className="form-grid cols-2" style={{ marginTop:12, gap:8 }}>
          <label className="field"><span className="field-label">С</span><input type="date" className="input" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></label>
          <label className="field"><span className="field-label">По</span><input type="date" className="input" value={dateTo} onChange={e => setDateTo(e.target.value)} /></label>
        </div>
        {(dateFrom || dateTo) && <button className="link" style={{ marginTop:8 }} onClick={() => { setDateFrom(''); setDateTo('') }}><X size={16} /> Сбросить даты</button>}
      </div>

      {filtered.length === 0 && <div className="empty">{days.length ? 'За эти даты записей нет' : 'Записей пока нет. Внеси данные во вкладке «День».'}</div>}

      {Object.entries(byMonth).map(([month, mDays]) => {
        const m = mDays.reduce((a, d) => {
          const s = calcDayStats(d.sales, d.expenses, [], [])
          const c = expensesByCat(d.expenses)
          a.net += s.net; a.returns += s.returns; a.bonus += s.bonus; a.baked += Number(d.baked) || 0
          a.revenue += s.revenue; a.costs += s.totalExpenses; a.profit += s.profit
          CATS.forEach(k => { a.cat[k] += c[k] || 0 })
          return a
        }, { net:0, returns:0, bonus:0, baked:0, revenue:0, costs:0, profit:0, cat: Object.fromEntries(CATS.map(k => [k, 0])) })
        return (
          <section key={month}>
            <div className="section-label">
              <span style={{ color:'var(--text)', fontSize:15, fontWeight:600 }}>{fmtMonthLabel(month)}</span>
              <span className={m.profit < 0 ? 'neg' : ''} style={{ fontWeight:600 }}>{fmtMoney(m.profit)}</span>
            </div>
            <div className="card">
              <div className="stats" style={{ marginBottom:8 }}>
                <Stat label="Продажи" value={fmtMoney(m.revenue)} note={`${m.net} шт без возвратов`} />
                <Stat label="Расходы" value={fmtMoney(m.costs)} />
              </div>
              <KV label="Испечено" value={`${m.baked} шт`} />
              <KV label="Возвраты" value={`${m.returns} шт`} />
              {m.bonus > 0 && <KV label="Бонус" value={`${m.bonus} шт`} />}
              {CATS.map(k => m.cat[k] > 0 && <KV key={k} label={CAT_LABEL[k]} value={fmtMoney(m.cat[k])} />)}
              <KV className="total" label="Прибыль" value={fmtMoney(m.profit)} valueClass={m.profit < 0 ? 'neg' : ''} />
            </div>
            <div className="group" style={{ marginTop:8 }}>
              {mDays.map(d => {
                const s = calcDayStats(d.sales, d.expenses, [], [])
                const open = openDay === d.id
                return (
                  <div key={d.id}>
                    <button className="row" onClick={() => setOpenDay(open ? null : d.id)} aria-expanded={open}>
                      <div className="row-main">
                        <div className="row-title">{dateHeader(d.date)}</div>
                        <div className="row-sub">{s.net} шт · продажи {fmtMoney(s.revenue)}</div>
                      </div>
                      <span className={'row-value ' + (s.profit < 0 ? 'neg' : '')}>{fmtMoney(s.profit)}</span>
                      <ChevronDown size={18} className="faint" style={{ transform: open ? 'rotate(180deg)' : 'none', transition:'transform .2s var(--ease)' }} />
                    </button>
                    {open && <DayDetail day={d} shops={shops} stats={s} />}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function DayDetail({ day, shops, stats }) {
  const baked = Number(day.baked) || 0
  const sales = day.sales.filter(s => s.quantity > 0 || s.returns > 0 || s.bonus > 0)
  return (
    <div style={{ padding:'4px 16px 16px', borderTop:'1px solid var(--line)', background:'var(--surface-2)' }}>
      {sales.length > 0 && <div className="field-label" style={{ marginTop:12 }}>Продажи</div>}
      {sales.map(s => {
        const net = (s.quantity || 0) - (s.returns || 0)
        const paid = (Number(s.paid_cash) || 0) + (Number(s.paid_kaspi) || 0)
        const sum = net * s.price
        const parts = [`${s.quantity} шт`, s.returns > 0 && `возврат ${s.returns}`, s.bonus > 0 && `бонус ${s.bonus}`, `по ${fmtMoney(s.price)}`].filter(Boolean).join(' · ')
        return (
          <div key={s.id} className="kv" style={{ alignItems:'flex-start' }}>
            <span><span style={{ color:'var(--text)' }}>{shops.find(sh => sh.id === s.shop_id)?.name || '—'}</span><br /><span className="faint" style={{ fontSize:13 }}>{parts}{sum > 0 && paid < sum - 0.5 ? ` · не оплачено ${fmtMoney(sum - paid)}` : ''}</span></span>
            <span>{fmtMoney(sum)}</span>
          </div>
        )
      })}
      {CATS.map(cat => {
        const items = (day.expenses || []).filter(e => (e.category || '💸 Расходы') === cat)
        if (!items.length) return null
        return (
          <div key={cat}>
            <div className="field-label" style={{ marginTop:12 }}>{CAT_LABEL[cat]}</div>
            {items.map(e => <KV key={e.id} label={e.name || '—'} value={'−' + fmtMoney(e.amount)} />)}
          </div>
        )
      })}
      {baked > 0 && <div className="muted" style={{ fontSize:13, marginTop:12 }}>Испечено {baked} · выдано {stats.given} · на руках {dayRemaining(baked, stats.given)}</div>}
    </div>
  )
}
