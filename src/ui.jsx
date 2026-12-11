import { useEffect, useState } from 'react'
import { onSaveStatus } from './save'

export function Loading() {
  return (
    <div className="page" style={{ display:'flex', alignItems:'center', justifyContent:'center', minHeight:'60vh' }}>
      <div className="spinner" />
    </div>
  )
}

// Вместо вечной загрузки — понятное сообщение и кнопка «Повторить»
export function ErrorBox({ error, onRetry }) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  const net = offline || /fetch|network|failed|timeout/i.test(String(error?.message || error))
  return (
    <div className="page" style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', minHeight:'60vh', padding:24, textAlign:'center', gap:12 }}>
      <div style={{ fontSize:44 }}>{net ? '📡' : '⚠️'}</div>
      <div style={{ fontSize:17, fontWeight:800 }}>{net ? 'Нет связи с базой' : 'Что-то пошло не так'}</div>
      <div style={{ fontSize:13, color:'var(--muted)', maxWidth:300 }}>
        {net ? 'Проверь интернет и попробуй ещё раз.' : String(error?.message || error)}
      </div>
      {onRetry && <button className="btn btn-primary" onClick={onRetry} style={{ marginTop:8 }}>Повторить</button>}
    </div>
  )
}

// Загрузка данных с обработкой ошибок: const { data, error, loading, reload } = useLoad(fn, deps)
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
  const [s, setS] = useState('idle')
  useEffect(() => onSaveStatus(setS), [])
  if (s === 'idle') return null
  const map = {
    saving: ['⏳ Сохраняется…', 'var(--muted)'],
    saved:  ['✓ Сохранено', 'var(--green)'],
    error:  ['⚠ Нет связи — сохраню, когда появится интернет', 'var(--red)'],
  }
  const [text, color] = map[s]
  return (
    <div style={{ position:'fixed', top:'calc(env(safe-area-inset-top) + 8px)', left:'50%', transform:'translateX(-50%)', zIndex:300,
      background:'var(--bg2)', border:`1px solid ${color}`, color, borderRadius:20, padding:'5px 14px', fontSize:12, fontWeight:700,
      whiteSpace:'nowrap', boxShadow:'0 4px 16px rgba(0,0,0,.4)' }}>
      {text}
    </div>
  )
}

// Поле с кнопками − / +
export function Stepper({ value, onChange, color, step = 1, placeholder = '0' }) {
  const v = Number(value) || 0
  return (
    <div className="stepper" style={color ? { borderColor: v > 0 ? color + '66' : undefined } : undefined}>
      <button type="button" onClick={() => onChange(Math.max(0, v - step))} aria-label="меньше">−</button>
      <input type="number" inputMode="numeric" value={value || ''} placeholder={placeholder}
        onChange={e => onChange(Math.max(0, parseInt(e.target.value) || 0))}
        onFocus={e => e.target.select()} style={color && v > 0 ? { color } : undefined} />
      <button type="button" onClick={() => onChange(v + step)} aria-label="больше">+</button>
    </div>
  )
}

export function Row({ label, value, valColor, bold, size, sub }) {
  return (
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', fontSize:size||13, padding:'4px 0', gap:8 }}>
      <span style={{ color:'var(--muted)' }}>{label}{sub && <span style={{ fontSize:11, marginLeft:6 }}>{sub}</span>}</span>
      <span style={{ color:valColor||'var(--text)', fontWeight:bold?800:500, whiteSpace:'nowrap' }}>{value}</span>
    </div>
  )
}

export function Tile({ label, value, color, sub, wide }) {
  return (
    <div className="tile" style={{ gridColumn: wide ? '1/-1' : undefined }}>
      <div className="tile-label">{label}</div>
      <div className="tile-value" style={{ color: color || 'var(--text)' }}>{value}</div>
      {sub && <div style={{ fontSize:11, color:'var(--muted)', marginTop:2 }}>{sub}</div>}
    </div>
  )
}

export function Chips({ options, value, onChange }) {
  return (
    <div className="chips">
      {options.map(o => (
        <button key={o.value} type="button" className={'chip' + (o.value === value ? ' active' : '')} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Modal({ children, onClose }) {
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:200, display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e => e.stopPropagation()} className="fade-in"
        style={{ background:'var(--bg2)', borderTop:'1px solid var(--border)', borderRadius:'18px 18px 0 0', padding:'20px 18px calc(20px + env(safe-area-inset-bottom))', width:'100%', maxWidth:480, maxHeight:'88vh', overflowY:'auto' }}>
        {children}
      </div>
    </div>
  )
}
