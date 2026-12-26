import { useState, useRef } from 'react'
import { ChevronLeft, ChevronRight, Check, X } from 'lucide-react'
import { supabase, must } from '../supabase'
import { hasPending, forgetDays } from '../save'
import { useLoad, KV, Segmented, Sheet } from '../ui'
import { todayStr, dateAdd, localDateStr, dateLong, dateShort, fmtMoney, fmtMonthLabel } from '../utils'

const daysWord = n => n % 10 === 1 && n % 100 !== 11 ? 'день' : [2,3,4].includes(n % 10) && ![12,13,14].includes(n % 100) ? 'дня' : 'дней'
const shopsOf = n => n % 10 === 1 && n % 100 !== 11 ? 'магазина' : 'магазинов'
const dayMonth = d => new Date(d + 'T00:00:00').toLocaleDateString('ru-RU', { day:'numeric', month:'long' })
const full = d => d.slice(0, 4) === todayStr().slice(0, 4) ? dayMonth(d) : dateLong(d)
// «1 декабря – 18 декабря» → «с 1 по 18 декабря»
function span(a, b) {
  if (a >= b) return full(b)
  return a.slice(0, 7) === b.slice(0, 7) ? `с ${Number(a.slice(8))} по ${full(b)}` : `с ${full(a)} по ${full(b)}`
}
const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); return localDateStr(new Date(y, m - 1 + n, 1)).slice(0, 7) }

// «10 дек. 2026» — коротко, чтобы две даты встали рядом
const dayShort = d => `${dateShort(d).replace(/\.?$/, '.')} ${d.slice(0, 4)}`

// Очистка записей: всё по выбранный день или отрезок между датами. Даты → что сотрётся → готово
export default function ClearSheet({ onClose }) {
  const [from, setFrom] = useState('')          // пусто = с самого начала
  const [date, setDate] = useState('')
  const [active, setActive] = useState('to')    // какое поле заполняет календарь
  const [step, setStep] = useState('date')   // date | confirm | done
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [done, setDone] = useState(null)
  const lock = useRef(false)
  // пока дата не выбрана, спрашиваем только первый день с записями
  const q = useLoad(async () => ({ key: from + '/' + date, ...(await must(supabase.rpc('clear_preview', { p_from: from || null, p_date: date || '1900-01-01' }))) }), [from, date])
  const p = date && q.data?.key === from + '/' + date ? q.data : null
  const first = q.data?.first
  const part = p?.from                           // база вернула начало — значит, до отрезка есть записи
  const period = p && (part ? span(part, date) : span(p.first < date ? p.first : date, date))
  const total = p ? p.days + p.payments + p.handovers : 0
  const hasOld = p && (Number(p.debt_lost) > 0.5 || Number(p.cash_lost) > 0.5)
  const what = p?.days > 0 ? `${p.days} ${daysWord(p.days)}` : 'записи'

  function pick(d) {
    if (active === 'to') { setDate(d); if (from > d) setFrom('') }
    else { setFrom(d); if (!date || d > date) { setDate(''); setActive('to') } }
  }
  async function clear() {
    if (lock.current) return
    if (hasPending()) return setErr('Ещё не все правки сохранились. Подожди немного и нажми снова')
    lock.current = true; setBusy(true); setErr('')
    try {
      await must(supabase.rpc('clear_until', { p_from: from || null, p_date: date, p_keep_debts: keep || !hasOld }))
      forgetDays()
      setDone({ ...p, period, kept: keep || !hasOld }); setStep('done')
    } catch (e) { setErr('Не получилось: ' + (e.message || e)) }
    lock.current = false; setBusy(false)
  }

  if (step === 'done') return (
    <Sheet title={<span style={{ display:'flex', alignItems:'center', gap:8 }}><Check size={20} className="pos" /> Очищено</span>}
      subtitle={done.from ? `Записей ${done.period} больше нет` : done.next ? `Первый день в приложении теперь ${full(done.next)}` : 'Записей в приложении больше нет'} onClose={() => onClose(true)}
      actions={<button className="btn btn-primary" onClick={() => onClose(true)}>Понятно</button>}>
      <div className="card" style={{ padding:'8px 16px' }}>
        <KV label="Стёрто дней" value={done.days} />
        <KV label="Продажи и возвраты" value={done.sales} />
        <KV label="Расходы" value={done.expenses} />
        <KV label="Оплаты и сдачи наличных" value={done.payments + done.handovers} />
      </div>
      <div className="section-label">Сейчас в приложении</div>
      <div className="card" style={{ padding:'8px 16px' }}>
        <KV label="Магазины должны" value={fmtMoney(done.kept ? done.debt_now : done.debt_after)} />
        {done.cash_now != null && <KV label="Наличные у развозчиков" value={fmtMoney(done.kept ? done.cash_now : done.cash_after)} />}
        <KV label="Магазинов" value={done.shops} />
      </div>
    </Sheet>
  )

  if (step === 'confirm' && p) {
    const next = dateAdd(date, 1)
    const month = fmtMonthLabel(date.slice(0, 7)).split(' ')[0].toLowerCase()
    const past = date < todayStr()
    const rest = part ? ` и все дни до ${past && part.slice(0, 7) === date.slice(0, 7) ? Number(part.slice(8)) : full(part)}${past ? ` и после ${full(date)}` : ''}`
      : past ? ` и все дни с ${full(next)}` : ''
    const report = part ? (part.slice(0, 7) === date.slice(0, 7) ? `Отчёт за ${month} посчитается без этих дней.` : 'Отчёты посчитаются без этих дней.')
      : past && next.slice(0, 7) === date.slice(0, 7) ? `Отчёт за ${month} будет считаться только с ${Number(next.slice(8))}-го.` : 'Отчёты за стёртые дни станут пустыми.'
    const lost = [
      Number(p.debt_lost) > 0.5 && `${fmtMoney(p.debt_lost)} долга ${p.debt_shops} ${shopsOf(p.debt_shops)}`,
      Number(p.cash_lost) > 0.5 && `${fmtMoney(p.cash_lost)} несданных наличных (${p.cash_names.join(', ')})`,
    ].filter(Boolean).join(' и ')
    return (
      <Sheet title={`Стереть ${what}?`} subtitle={period.replace(/^с/, 'С') + (period[0] === 'с' ? ' включительно' : '')} onClose={() => !busy && onClose()}
        actions={<><button className="btn btn-secondary" disabled={busy} onClick={() => { setErr(''); setStep('date') }}>Назад</button>
          <button className="btn btn-erase" disabled={busy} onClick={clear}>{busy ? 'Стираю…' : `Стереть ${what}`}</button></>}>
        <div className="section-label" style={{ marginTop:0 }}>Сотрётся</div>
        <div className="card" style={{ padding:'8px 16px' }}>
          <KV label="Продажи и возвраты" value={p.sales} />
          <KV label="Расходы" value={p.expenses} />
          <KV label="Оплаты долгов" value={p.payments} />
          <KV label="Сдачи наличных" value={p.handovers} />
        </div>
        <div className="section-label" style={{ marginTop:16 }}>{part ? 'Долги и наличные за эти дни' : 'Старые долги и несданные наличные'}</div>
        {hasOld && <Segmented value={keep} onChange={setKeep} options={[{ value:false, label:'Стереть тоже' }, { value:true, label:'Оставить' }]} />}
        <div className="card" style={{ padding:'8px 16px 12px', marginTop: hasOld ? 8 : 0 }}>
          <Change label="Магазины должны" from={p.debt_now} to={keep ? p.debt_now : p.debt_after} />
          {p.cash_now != null && <Change label="У развозчиков" from={p.cash_now} to={keep ? p.cash_now : p.cash_after} />}
          <div className={hasOld && !keep ? 'neg' : 'muted'} style={{ fontSize:13, marginTop:4 }}>
            {!hasOld ? 'За эти дни всё оплачено и сдано, суммы не изменятся.'
              : keep ? `Останутся ${lost}. Долг будет одной строкой «Долг ${p.label}».`
              : `Пропадут ${lost}.`}
          </div>
          {part && <div className="muted" style={{ fontSize:13, marginTop:6 }}>{keep ? `Долги до ${full(part)} тоже не изменятся.` : `Долги до ${full(part)} не изменятся, оплаты за них останутся засчитанными.`}</div>}
        </div>
        <div className="section-label" style={{ marginTop:16 }}>Останется</div>
        <div className="muted" style={{ fontSize:14, margin:'0 4px' }}>
          Магазины, цены, телефоны, развозчики, материалы{rest}. {report}
        </div>
        <div className="faint" style={{ fontSize:13, textAlign:'center', marginTop:16 }}>Вернуть стёртое в приложении нельзя</div>
        {err && <div className="neg" style={{ fontSize:14, marginTop:12 }}>{err}</div>}
      </Sheet>
    )
  }

  return (
    <Sheet title="Очистить записи" subtitle="Всё по выбранный день или только отрезок" onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button>
        <button className="btn btn-primary" disabled={!date || !total} onClick={() => setStep('confirm')}>Дальше</button></>}>
      <div className="form-grid cols-2">
        <div><span className="field-label">С</span>
          <div className={'input cal-field' + (active === 'from' ? ' on' : '')}>
            <button type="button" onClick={() => setActive('from')}>{from ? dayShort(from) : 'С самого начала'}</button>
            {from && <button type="button" className="cal-x" onClick={() => { setFrom(''); setActive('to') }} aria-label="С самого начала"><X size={16} /></button>}
          </div></div>
        <div><span className="field-label">По, включительно</span>
          <div className={'input cal-field' + (active === 'to' ? ' on' : '')}>
            <button type="button" className={date ? '' : 'faint'} onClick={() => setActive('to')}>{date ? dayShort(date) : 'Выбери день'}</button>
          </div></div>
      </div>
      <MonthPicker from={from} to={date} first={first} onChange={pick} />
      <div className="notice" style={{ marginTop:12, display:'block', minHeight:64 }}>
        {q.error ? <><b>Не удалось посчитать</b><div className="muted" style={{ fontSize:13, marginTop:2 }}>
            {/clear_preview/.test(q.error.message || '') ? 'Сначала нужно обновить базу' : 'Проверь интернет.'} <button className="link" style={{ padding:0 }} onClick={q.reload}>Повторить</button></div></>
          : !date ? <><b>{from ? 'Выбери последний день' : 'День не выбран'}</b>{first && <div className="muted" style={{ fontSize:13, marginTop:2 }}>Самая ранняя запись: {full(first)}</div>}</>
          : !p ? <span className="muted">Считаю…</span>
          : !total ? <><b>Стирать нечего</b><div className="muted" style={{ fontSize:13, marginTop:2 }}>{from ? 'За эти дни' : 'За этот день и раньше'} записей нет</div></>
          : <><b>Сотрётся {what}: {period}</b><div className="muted" style={{ fontSize:13, marginTop:2 }}>
              {part ? `Дни до ${full(part)}${date < todayStr() ? ` и после ${full(date)}` : ''} останутся` : date < todayStr() ? `Записи с ${full(dateAdd(date, 1))} останутся` : 'Дней с записями в приложении не останется'}</div></>}
      </div>
    </Sheet>
  )
}

function Change({ label, from, to }) {
  const changed = Math.abs(from - to) > 0.5
  return (
    <div className="kv"><span>{label}</span>
      <span>{changed && <span className="faint">{fmtMoney(from)} → </span>}<b className={changed ? 'neg' : ''} style={{ fontWeight:600 }}>{fmtMoney(to)}</b></span></div>
  )
}

// Календарь на месяц: дни, которые сотрутся, закрашены
function MonthPicker({ from, to, first, onChange }) {
  const today = todayStr()
  const [ym, setYm] = useState((to || today).slice(0, 7))
  const lead = (new Date(ym + '-01T00:00:00').getDay() + 6) % 7
  const [y, m] = ym.split('-').map(Number)
  const count = new Date(y, m, 0).getDate()
  const cells = Array.from({ length: count }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)
  const canBack = first && ym > first.slice(0, 7), canNext = ym < today.slice(0, 7)
  return (
    <div className="cal">
      <div className="cal-head"><b>{fmtMonthLabel(ym)}</b>
        <span>
          <button type="button" className="icon-btn" disabled={!canBack} onClick={() => setYm(shiftMonth(ym, -1))} aria-label="Предыдущий месяц"><ChevronLeft size={20} /></button>
          <button type="button" className="icon-btn" disabled={!canNext} onClick={() => setYm(shiftMonth(ym, 1))} aria-label="Следующий месяц"><ChevronRight size={20} /></button>
        </span></div>
      <div className="cal-grid num">
        {['пн','вт','ср','чт','пт','сб','вс'].map(d => <span key={d} className="cal-wd">{d}</span>)}
        {cells.map((d, i) => (
          <button key={d} type="button" disabled={d > today} aria-label={full(d)} aria-pressed={d === to || d === from}
            className={'cal-day' + (d === to || d === from ? ' sel' : to && d < to && first && d >= (from || first) ? ' in' : '')}
            style={i === 0 ? { gridColumnStart: lead + 1 } : undefined} onClick={() => onChange(d)}>{i + 1}</button>
        ))}
      </div>
    </div>
  )
}
