import { useEffect, useState } from 'react'
import { Minus, Plus, WifiOff, AlertTriangle, Check, Loader2 } from 'lucide-react'
import { onSaveStatus } from './save'

export function Loading() {
  return <div className="center"><div className="spinner" /></div>
}

// Вместо вечной загрузки — понятное сообщение и кнопка «Повторить»
export function ErrorBox({ error, onRetry }) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  const net = offline || /fetch|network|failed|timeout/i.test(String(error?.message || error))
  return (
    <div className="center">
      {net ? <WifiOff size={28} strokeWidth={1.5} className="muted" /> : <AlertTriangle size={28} strokeWidth={1.5} className="muted" />}
      <div style={{ fontSize:17, fontWeight:600 }}>{net ? 'Нет связи с базой' : 'Не удалось загрузить'}</div>
      <div className="muted" style={{ fontSize:14, maxWidth:300 }}>
        {net ? 'Проверь интернет и попробуй ещё раз' : String(error?.message || error)}
      </div>
      {onRetry && <button className="btn btn-secondary" onClick={onRetry} style={{ marginTop:8 }}>Повторить</button>}
    </div>
  )
}

// Загрузка данных с обработкой ошибок
export function useLoad(fn, deps = []) {
  const [st, setSt] = useState({ data: null, error: null, loading: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    setSt(s => ({ ...s, loading: true, error: null }))
    const t = setTimeout(() => alive && setSt(s => s.loading ? { ...s, error: new Error('timeout'), loading: false } : s), 20000)
    fn().then(
      data => { if (alive) setSt({ data, error: null, loading: false }) },
      error => { if (alive) setSt({ data: null, error, loading: false }) },
    ).finally(() => clearTimeout(t))
    return () => { alive = false; clearTimeout(t) }
  }, [...deps, n])
  return { ...st, reload: () => setN(x => x + 1), setData: d => setSt(s => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) }
}

export function SaveIndicator() {
  const [s, setS] = useState({ status: 'idle', error: '' })
  useEffect(() => onSaveStatus((status, error) => setS({ status, error })), [])
  if (s.status === 'idle') return null
  const map = {
    saving: [<Loader2 key="i" size={14} className="spin-icon" />, 'Сохраняется'],
    saved:  [<Check key="i" size={14} className="pos" />, 'Сохранено'],
    error:  [<WifiOff key="i" size={14} className="accent" />, 'Нет связи. Сохраню, когда появится интернет'],
    denied: [<AlertTriangle key="i" size={14} className="neg" />, s.error || 'Не сохранилось'],
  }
  const [icon, text] = map[s.status]
  return <div className="toast" role="status">{icon}<span>{text}</span></div>
}

// Поле с кнопками − / +
export function Stepper({ value, onChange, step = 1, label }) {
  const v = Number(value) || 0
  return (
    <div className="stepper">
      <button type="button" onClick={() => onChange(Math.max(0, +(v - step).toFixed(2)))} aria-label={`${label || ''} меньше`}><Minus size={16} strokeWidth={1.75} /></button>
      <input type="number" inputMode={step % 1 ? 'decimal' : 'numeric'} value={value || ''} placeholder="0" aria-label={label}
        onChange={e => { const n = step % 1 ? parseFloat(e.target.value) : parseInt(e.target.value); onChange(Math.max(0, n || 0)) }}
        onFocus={e => e.target.select()} />
      <button type="button" onClick={() => onChange(+(v + step).toFixed(2))} aria-label={`${label || ''} больше`}><Plus size={16} strokeWidth={1.75} /></button>
    </div>
  )
}

export function KV({ label, value, className = '', valueClass = '' }) {
  return <div className={'kv ' + className}><span>{label}</span><span className={valueClass}>{value}</span></div>
}

export function Stat({ label, value, note, valueClass = '' }) {
  return (
    <div className="stat">
      <div className={'stat-value ' + valueClass}>{value}</div>
      <div className="stat-label">{label}</div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  )
}

export function Chips({ options, value, onChange }) {
  return (
    <div className="chips">
      {options.map(o => (
        <button key={String(o.value)} type="button" className={'chip' + (o.value === value ? ' active' : '')} onClick={() => onChange(o.value)}>
          {o.label}{o.count != null && <span className="count">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="segmented">
      {options.map(o => (
        <button key={String(o.value)} type="button" className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Sheet({ children, onClose, title, subtitle, actions }) {
  useEffect(() => {
    // запоминаем, где был список, и возвращаем туда после закрытия окна
    const y = window.scrollY
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
      window.scrollTo(0, y)
      requestAnimationFrame(() => window.scrollTo(0, y))
      setTimeout(() => window.scrollTo(0, y), 400)   // после обновления данных список мог перестроиться
    }
  }, [])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="sheet-grip" />
        {title && (
          <div className="sheet-head">
            <div style={{ minWidth:0 }}>
              <div className="sheet-title">{title}</div>
              {subtitle && <div className="muted" style={{ fontSize:14, marginTop:2 }}>{subtitle}</div>}
            </div>
          </div>
        )}
        {children}
        {actions && <div className="sheet-actions">{actions}</div>}
      </div>
    </div>
  )
}
// старое имя
export const Modal = ({ children, onClose }) => <Sheet onClose={onClose}>{children}</Sheet>
