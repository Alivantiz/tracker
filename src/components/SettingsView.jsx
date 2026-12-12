import { useState, useRef, useEffect } from 'react'
import { Pencil, KeyRound, ChevronRight, Plus, Search, Archive, RotateCcw, Trash2, LogOut, Check, GripVertical, ChevronUp, Bell, BellOff, Download } from 'lucide-react'
import { supabase, must, fetchAll } from '../supabase'
import { pushSupported, pushStatus, enablePush, disablePush, isStandalone, isIOS } from '../push'
import { useAuth } from '../auth'
import { Loading, ErrorBox, useLoad, Sheet, Segmented } from '../ui'
import { fmtMoney, normalize, CATS, CAT_LABEL } from '../utils'

const TPL_CATS = [{ value:'Закупы', label:'Закупы' }, { value:'Расходы', label:'Расходы' }, { value:'Зарплата', label:'Зарплата' }]
const MAT_CATS = CATS.map(c => ({ value:c, label:CAT_LABEL[c] }))
const LOGIN_RE = /^[a-z0-9_.-]{3,}$/
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) && n >= 0 ? n : null }

export default function SettingsView() {
  const { isOwner } = useAuth()
  return isOwner ? <OwnerSettings /> : (
    <div className="page">
      <div className="topbar"><div className="title">Профиль</div></div>
      <AccountSection />
    </div>
  )
}

function useToast() {
  const [msg, setMsg] = useState('')
  const t = useRef()
  const show = m => { setMsg(m); clearTimeout(t.current); t.current = setTimeout(() => setMsg(''), 2500) }
  const el = msg ? <div className="toast" role="status">{msg}</div> : null
  return [show, el]
}

function OwnerSettings() {
  const [toast, toastEl] = useToast()
  const [sheet, setSheet] = useState(null)   // { type, item }
  const [showArchived, setShowArchived] = useState(false)
  const q = useLoad(async () => {
    const [shops, materials, templates, staff] = await Promise.all([
      must(supabase.from('shops').select('*').order('sort_order')),
      must(supabase.from('materials').select('*').order('sort_order')),
      must(supabase.from('expense_templates').select('*').order('sort_order')),
      must(supabase.from('profiles').select('*').order('created_at')),
    ])
    return { shops, materials, templates, staff }
  }, [])
  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />
  if (q.loading || !q.data) return <Loading />
  const { shops, materials, templates, staff } = q.data
  const couriers = staff.filter(p => p.role === 'courier')
  const active = shops.filter(s => !s.archived), archived = shops.filter(s => s.archived)
  const courierName = id => couriers.find(c => c.id === id)?.name || 'Я сам'
  const close = (msg) => { setSheet(null); if (msg) { toast(msg); q.reload() } }

  async function restore(s) {
    const { error } = await supabase.from('shops').update({ archived: false }).eq('id', s.id)
    if (error) return toast('Не получилось: ' + error.message)
    toast('Магазин возвращён'); q.reload()
  }

  return (
    <div className="page">
      {toastEl}
      <div className="topbar"><div className="title">Настройки</div></div>

      <div className="section-label">Люди</div>
      <div className="group">
        {staff.map(p => (
          <button key={p.id} className="row" onClick={() => setSheet({ type:'person', item:p })}>
            <div className="row-main">
              <div className="row-title">{p.name}</div>
              <div className="row-sub">
                {p.login} · {p.role === 'owner' ? 'владелец, видит всё' : `развозчик, магазинов: ${active.filter(s => s.courier_id === p.id).length}`}
              </div>
            </div>
            <ChevronRight size={18} className="faint" />
          </button>
        ))}
        <button className="row link" onClick={() => setSheet({ type:'newPerson' })}><span style={{ display:'inline-flex', gap:8, alignItems:'center' }}><Plus size={18} /> Добавить развозчика</span></button>
      </div>

      <div className="section-label"><span>Магазины · {active.length}</span>
        {active.length > 1 && <button className="link" style={{ fontSize:13 }} onClick={() => setSheet({ type:'order' })}>Порядок по маршруту</button>}
      </div>
      <div className="group">
        {active.map(s => (
          <button key={s.id} className="row" onClick={() => setSheet({ type:'shop', item:s })}>
            <div className="row-main">
              <div className="row-title">{s.name}</div>
              {(couriers.length > 0 || s.phone) && <div className="row-sub">{[couriers.length > 0 && courierName(s.courier_id), s.phone].filter(Boolean).join(' · ')}</div>}
            </div>
            <span className={'row-value ' + (s.default_price ? '' : 'faint')}>{s.default_price ? fmtMoney(s.default_price) : 'без цены'}</span>
          </button>
        ))}
        <button className="row link" onClick={() => setSheet({ type:'shop', item:null })}><span style={{ display:'inline-flex', gap:8, alignItems:'center' }}><Plus size={18} /> Добавить магазин</span></button>
      </div>
      {archived.length > 0 && (
        <>
          <button className="link" style={{ margin:'8px 4px' }} onClick={() => setShowArchived(!showArchived)}>
            <Archive size={16} /> В архиве: {archived.length} {showArchived ? '— скрыть' : '— показать'}
          </button>
          {showArchived && (
            <div className="group">
              {archived.map(s => (
                <div key={s.id} className="row">
                  <div className="row-main"><div className="row-title faint">{s.name}</div></div>
                  <button className="btn btn-plain" onClick={() => restore(s)}><RotateCcw size={16} /> Вернуть</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="section-label">Быстрые расходы</div>
      <div className="muted" style={{ fontSize:13, margin:'-4px 4px 8px' }}>Появляются кнопками во вкладке расходов дня</div>
      <div className="group">
        {templates.map(t => (
          <button key={t.id} className="row" onClick={() => setSheet({ type:'tpl', item:t })}>
            <div className="row-main"><div className="row-title">{t.name}</div><div className="row-sub">{t.category}</div></div>
            <span className="row-value">{fmtMoney(t.amount)}</span>
          </button>
        ))}
        <button className="row link" onClick={() => setSheet({ type:'tpl', item:null })}><span style={{ display:'inline-flex', gap:8, alignItems:'center' }}><Plus size={18} /> Добавить</span></button>
      </div>

      <div className="section-label">Материалы</div>
      <div className="muted" style={{ fontSize:13, margin:'-4px 4px 8px' }}>Цена за единицу: в расходах выбираешь материал и вводишь количество</div>
      <div className="group">
        {materials.map(m => (
          <button key={m.id} className="row" onClick={() => setSheet({ type:'mat', item:m })}>
            <div className="row-main"><div className="row-title">{m.name}</div><div className="row-sub">{CAT_LABEL[m.category] || 'Расходы'}</div></div>
            <span className="row-value">{fmtMoney(m.price_per_unit)} <span className="faint">/ {m.unit}</span></span>
          </button>
        ))}
        <button className="row link" onClick={() => setSheet({ type:'mat', item:null })}><span style={{ display:'inline-flex', gap:8, alignItems:'center' }}><Plus size={18} /> Добавить</span></button>
      </div>

      <BackupSection />
      <AccountSection />

      {sheet?.type === 'order' && <OrderSheet shops={active} onClose={close} />}
      {sheet?.type === 'shop' && <ShopSheet shop={sheet.item} shops={shops} couriers={couriers} onClose={close} />}
      {sheet?.type === 'tpl' && <TplSheet tpl={sheet.item} templates={templates} onClose={close} />}
      {sheet?.type === 'mat' && <MatSheet mat={sheet.item} materials={materials} onClose={close} />}
      {sheet?.type === 'newPerson' && <NewPersonSheet onClose={close} />}
      {sheet?.type === 'person' && <PersonSheet person={sheet.item} shops={active} staff={staff} onClose={close} />}
    </div>
  )
}

function Err({ text }) { return text ? <div className="neg" style={{ fontSize:14, marginTop:12 }}>{text}</div> : null }

function ShopSheet({ shop, shops, couriers, onClose }) {
  const [f, setF] = useState({ name: shop?.name || '', price: shop?.default_price ? String(shop.default_price) : '', courier: shop?.courier_id || '', phone: shop?.phone || '' })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  async function save() {
    const name = f.name.trim(), price = f.price === '' ? 0 : num(f.price)
    if (!name) return setErr('Введи название')
    if (price === null) return setErr('Цена — число, не меньше нуля')
    if (shops.some(s => s.id !== shop?.id && normalize(s.name) === normalize(name))) return setErr('Магазин с таким названием уже есть')
    setBusy(true)
    const phone = f.phone.trim()
    if (phone && phone.replace(/\D/g, '').length < 10) return setErr('Телефон — 10 или 11 цифр, например 8 707 123 45 67')
    const row = { name, default_price: price, courier_id: f.courier || null, phone: phone || null }
    const { error } = shop
      ? await supabase.from('shops').update(row).eq('id', shop.id)
      : await supabase.from('shops').insert({ ...row, sort_order: shops.reduce((a, s) => Math.max(a, s.sort_order || 0), 0) + 1 })
    setBusy(false)
    if (error) return setErr('Не получилось: ' + error.message)
    onClose(shop ? 'Сохранено' : 'Магазин добавлен')
  }
  async function archive() {
    if (!confirm(`Убрать «${shop.name}» в архив? История и долги сохранятся, вернуть можно в любой момент.`)) return
    const { error } = await supabase.from('shops').update({ archived: true }).eq('id', shop.id)
    if (error) return setErr('Не получилось: ' + error.message)
    onClose('Магазин в архиве')
  }
  return (
    <Sheet title={shop ? shop.name : 'Новый магазин'} onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>Сохранить</button></>}>
      <div className="form-grid">
        <label className="field"><span className="field-label">Название</span>
          <input className="input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus={!shop} /></label>
        <label className="field"><span className="field-label">Телефон для WhatsApp</span>
          <input className="input" type="tel" inputMode="tel" value={f.phone} placeholder="8 707 123 45 67" onChange={e => setF({ ...f, phone: e.target.value })} /></label>
        <label className="field"><span className="field-label">Цена за лепёшку, ₸</span>
          <input className="input" inputMode="decimal" value={f.price} placeholder="0" onChange={e => setF({ ...f, price: e.target.value })} /></label>
        {couriers.length > 0 && (
          <label className="field"><span className="field-label">Кто возит</span>
            <select className="select" value={f.courier} onChange={e => setF({ ...f, courier: e.target.value })}>
              <option value="">Я сам</option>
              {couriers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
        )}
      </div>
      <Err text={err} />
      {shop && <button className="btn btn-danger btn-block" style={{ marginTop:16 }} onClick={archive}><Archive size={16} /> Убрать в архив</button>}
    </Sheet>
  )
}

function TplSheet({ tpl, templates, onClose }) {
  const [f, setF] = useState({ name: tpl?.name || '', amount: tpl ? String(tpl.amount ?? '') : '', category: tpl?.category || 'Расходы' })
  const [err, setErr] = useState('')
  async function save() {
    const name = f.name.trim(), amount = num(f.amount)
    if (!name) return setErr('Введи название')
    if (amount === null) return setErr('Сумма — число, не меньше нуля')
    const row = { name, amount, category: f.category }
    const { error } = tpl ? await supabase.from('expense_templates').update(row).eq('id', tpl.id)
      : await supabase.from('expense_templates').insert({ ...row, sort_order: templates.reduce((a, t) => Math.max(a, t.sort_order || 0), 0) + 1 })
    if (error) return setErr('Не получилось: ' + error.message)
    onClose('Сохранено')
  }
  async function remove() {
    if (!confirm(`Удалить «${tpl.name}»? Уже внесённые расходы останутся.`)) return
    const { error } = await supabase.from('expense_templates').delete().eq('id', tpl.id)
    if (error) return setErr('Не получилось: ' + error.message)
    onClose('Удалено')
  }
  return (
    <Sheet title={tpl ? tpl.name : 'Быстрый расход'} onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button><button className="btn btn-primary" onClick={save}>Сохранить</button></>}>
      <div className="form-grid">
        <label className="field"><span className="field-label">Название</span>
          <input className="input" value={f.name} placeholder="ЗП рабочему" onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span className="field-label">Сумма, ₸</span>
          <input className="input" inputMode="decimal" value={f.amount} placeholder="5000" onChange={e => setF({ ...f, amount: e.target.value })} /></label>
        <div className="field"><span className="field-label">Раздел</span><Segmented options={TPL_CATS} value={f.category} onChange={c => setF({ ...f, category: c })} /></div>
      </div>
      <Err text={err} />
      {tpl && <button className="btn btn-danger btn-block" style={{ marginTop:16 }} onClick={remove}><Trash2 size={16} /> Удалить</button>}
    </Sheet>
  )
}

function MatSheet({ mat, materials, onClose }) {
  const [f, setF] = useState({ name: mat?.name || '', unit: mat?.unit || 'шт', price: mat ? String(mat.price_per_unit ?? '') : '', category: mat?.category || '📦 Закупы' })
  const [err, setErr] = useState('')
  async function save() {
    const name = f.name.trim(), price = num(f.price)
    if (!name) return setErr('Введи название')
    if (price === null) return setErr('Цена — число, не меньше нуля')
    const row = { name, unit: f.unit.trim() || 'шт', price_per_unit: price, category: f.category }
    const { error } = mat ? await supabase.from('materials').update(row).eq('id', mat.id)
      : await supabase.from('materials').insert({ ...row, sort_order: materials.reduce((a, m) => Math.max(a, m.sort_order || 0), 0) + 1 })
    if (error) return setErr('Не получилось: ' + error.message)
    onClose('Сохранено')
  }
  async function remove() {
    if (!confirm(`Удалить «${mat.name}»? Уже внесённые расходы останутся.`)) return
    const { error } = await supabase.from('materials').delete().eq('id', mat.id)
    if (error) return setErr('Не получилось: ' + error.message)
    onClose('Удалено')
  }
  return (
    <Sheet title={mat ? mat.name : 'Новый материал'} onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button><button className="btn btn-primary" onClick={save}>Сохранить</button></>}>
      <div className="form-grid">
        <label className="field"><span className="field-label">Название</span>
          <input className="input" value={f.name} placeholder="Мука" onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <div className="form-grid cols-2">
          <label className="field"><span className="field-label">Единица</span>
            <input className="input" value={f.unit} placeholder="мешок" onChange={e => setF({ ...f, unit: e.target.value })} /></label>
          <label className="field"><span className="field-label">Цена за единицу, ₸</span>
            <input className="input" inputMode="decimal" value={f.price} placeholder="8500" onChange={e => setF({ ...f, price: e.target.value })} /></label>
        </div>
        <div className="field"><span className="field-label">Раздел расходов</span><Segmented options={MAT_CATS} value={f.category} onChange={c => setF({ ...f, category: c })} /></div>
      </div>
      <Err text={err} />
      {mat && <button className="btn btn-danger btn-block" style={{ marginTop:16 }} onClick={remove}><Trash2 size={16} /> Удалить</button>}
    </Sheet>
  )
}

function NewPersonSheet({ onClose }) {
  const [f, setF] = useState({ name:'', login:'', password:'' })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  async function save() {
    const login = f.login.trim().toLowerCase()
    if (!f.name.trim()) return setErr('Введи имя')
    if (!LOGIN_RE.test(login)) return setErr('Логин — латиница или цифры, от 3 символов')
    if (f.password.length < 6) return setErr('Пароль — от 6 символов')
    setBusy(true)
    const { error } = await supabase.rpc('create_staff', { p_login: login, p_name: f.name.trim(), p_password: f.password })
    setBusy(false)
    if (error) return setErr(error.message)
    onClose('Развозчик добавлен. Отметь его магазины')
  }
  return (
    <Sheet title="Новый развозчик" onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>Добавить</button></>}>
      <div className="form-grid">
        <label className="field"><span className="field-label">Имя</span><input className="input" value={f.name} placeholder="Ерлан" onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span className="field-label">Логин</span><input className="input" value={f.login} placeholder="erlan" autoCapitalize="none" autoCorrect="off" onChange={e => setF({ ...f, login: e.target.value })} /></label>
        <label className="field"><span className="field-label">Пароль</span><input className="input" value={f.password} placeholder="от 6 символов" onChange={e => setF({ ...f, password: e.target.value })} /></label>
      </div>
      <Err text={err} />
    </Sheet>
  )
}

function PersonSheet({ person, shops, staff, onClose }) {
  const [mode, setMode] = useState(null)   // null | 'edit' | 'pw' | 'shops'
  const [name, setName] = useState(person.name), [login, setLogin] = useState(person.login), [pw, setPw] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const courier = person.role === 'courier'

  async function saveEdit() {
    const l = login.trim().toLowerCase()
    if (!name.trim()) return setErr('Введи имя')
    setBusy(true); setErr('')
    if (l !== person.login) {
      if (!LOGIN_RE.test(l)) { setBusy(false); return setErr('Логин — латиница или цифры, от 3 символов') }
      const { error } = await supabase.rpc('set_staff_login', { p_user: person.id, p_login: l })
      if (error) { setBusy(false); return setErr(error.message) }
    }
    if (name.trim() !== person.name) {
      const { error } = await supabase.from('profiles').update({ name: name.trim() }).eq('id', person.id)
      if (error) { setBusy(false); return setErr(error.message) }
    }
    setBusy(false); onClose(l !== person.login ? `Новый логин: ${l}` : 'Сохранено')
  }
  async function savePw() {
    if (pw.length < 6) return setErr('Пароль — от 6 символов')
    setBusy(true)
    const { error } = await supabase.rpc('set_staff_password', { p_user: person.id, p_password: pw })
    setBusy(false)
    if (error) return setErr(error.message)
    onClose('Пароль изменён')
  }

  if (mode === 'shops') return <AssignShops courier={person} shops={shops} staff={staff} onClose={onClose} />
  const actions = mode === 'edit' ? <><button className="btn btn-secondary" onClick={() => setMode(null)}>Назад</button><button className="btn btn-primary" disabled={busy} onClick={saveEdit}>Сохранить</button></>
    : mode === 'pw' ? <><button className="btn btn-secondary" onClick={() => setMode(null)}>Назад</button><button className="btn btn-primary" disabled={busy} onClick={savePw}>Задать</button></>
    : null
  return (
    <Sheet title={person.name} subtitle={courier ? 'Развозчик' : 'Владелец'} onClose={() => onClose()} actions={actions}>
      {mode === null && (
        <div className="group">
          <button className="row" onClick={() => setMode('edit')}><span className="row-main" style={{ display:'flex', gap:12, alignItems:'center' }}><Pencil size={18} className="muted" /> Имя и логин</span><span className="row-value muted">{person.login}</span></button>
          <button className="row" onClick={() => setMode('pw')}><span className="row-main" style={{ display:'flex', gap:12, alignItems:'center' }}><KeyRound size={18} className="muted" /> Новый пароль</span><ChevronRight size={18} className="faint" /></button>
          {courier && <button className="row" onClick={() => setMode('shops')}><span className="row-main" style={{ display:'flex', gap:12, alignItems:'center' }}><Check size={18} className="muted" /> Его магазины</span><span className="row-value muted">{shops.filter(s => s.courier_id === person.id).length}</span></button>}
        </div>
      )}
      {mode === 'edit' && (
        <div className="form-grid">
          <label className="field"><span className="field-label">Имя</span><input className="input" value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="field"><span className="field-label">Логин для входа</span><input className="input" value={login} autoCapitalize="none" autoCorrect="off" onChange={e => setLogin(e.target.value)} /></label>
        </div>
      )}
      {mode === 'pw' && (
        <label className="field"><span className="field-label">Новый пароль для {person.name}</span>
          <input className="input" value={pw} placeholder="от 6 символов" autoFocus onChange={e => setPw(e.target.value)} /></label>
      )}
      <Err text={err} />
    </Sheet>
  )
}

function AssignShops({ courier, shops, staff, onClose }) {
  const [sel, setSel] = useState(() => new Set(shops.filter(s => s.courier_id === courier.id).map(s => s.id)))
  const [search, setSearch] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const nameOf = id => staff.find(p => p.id === id)?.name
  const toggle = id => setSel(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const list = shops.filter(s => !search || normalize(s.name).includes(normalize(search)))
  async function save() {
    setBusy(true)
    const add = shops.filter(s => sel.has(s.id) && s.courier_id !== courier.id).map(s => s.id)
    const remove = shops.filter(s => !sel.has(s.id) && s.courier_id === courier.id).map(s => s.id)
    const r1 = add.length ? await supabase.from('shops').update({ courier_id: courier.id }).in('id', add) : {}
    const r2 = remove.length ? await supabase.from('shops').update({ courier_id: null }).in('id', remove) : {}
    setBusy(false)
    const e = r1.error || r2.error
    if (e) return setErr('Не получилось: ' + e.message)
    onClose('Магазины сохранены')
  }
  return (
    <Sheet title={`Магазины: ${courier.name}`} subtitle={`Выбрано ${sel.size}`} onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button></>}>
      <div style={{ position:'relative', marginBottom:12 }}>
        <Search size={16} className="faint" style={{ position:'absolute', left:12, top:15 }} />
        <input className="input" style={{ paddingLeft:36 }} placeholder="Найти магазин" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="group">
        {list.map(s => {
          const other = s.courier_id && s.courier_id !== courier.id ? nameOf(s.courier_id) : null
          return (
            <label key={s.id} className="row" style={{ cursor:'pointer' }}>
              <span className="row-main"><span className="row-title">{s.name}</span>{other && <span className="row-sub" style={{ display:'block' }}>сейчас у {other}</span>}</span>
              <input type="checkbox" checked={sel.has(s.id)} onChange={() => toggle(s.id)} style={{ width:22, height:22, accentColor:'var(--accent)' }} />
            </label>
          )
        })}
        {list.length === 0 && <div className="row faint">Ничего не найдено</div>}
      </div>
      <Err text={err} />
    </Sheet>
  )
}

function AccountSection() {
  const { profile, signOut } = useAuth()
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState(null)
  async function change() {
    if (pw.length < 6) return setMsg({ bad:true, text:'Пароль — от 6 символов' })
    const { error } = await supabase.auth.updateUser({ password: pw })
    setMsg(error ? { bad:true, text:'Не получилось: ' + error.message } : { text:'Пароль изменён' }); if (!error) setPw('')
  }
  return (
    <>
      <div className="section-label">Мой аккаунт</div>
      <div className="card">
        <div style={{ fontWeight:600 }}>{profile?.name}</div>
        <div className="muted" style={{ fontSize:14, marginTop:2, marginBottom:16 }}>логин {profile?.login}</div>
        <label className="field"><span className="field-label">Новый пароль</span>
          <div style={{ display:'flex', gap:8 }}>
            <input className="input" type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="от 6 символов" />
            <button className="btn btn-secondary" onClick={change}>Сменить</button>
          </div></label>
        {msg && <div className={msg.bad ? 'neg' : 'pos'} style={{ fontSize:14, marginTop:8 }}>{msg.text}</div>}
      </div>
      <PushSection />
      <button className="btn btn-danger btn-block" style={{ marginTop:8 }} onClick={() => confirm('Выйти из аккаунта?') && signOut()}><LogOut size={16} /> Выйти</button>
    </>
  )
}

// ── Порядок магазинов перетаскиванием ─────────────────────────────────
function OrderSheet({ shops, onClose }) {
  const [list, setList] = useState(shops)
  const [drag, setDrag] = useState(null)   // { id, startY, startIdx, h, dy }
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const listRef = useRef(list); listRef.current = list

  function down(e, id) {
    const el = e.currentTarget.closest('.row')
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ id, startY: e.clientY, startIdx: list.findIndex(s => s.id === id), h: el.offsetHeight, dy: 0 })
  }
  function move(e) {
    if (!drag) return
    const dy = e.clientY - drag.startY
    const cur = listRef.current, from = cur.findIndex(s => s.id === drag.id)
    const to = Math.max(0, Math.min(cur.length - 1, drag.startIdx + Math.round(dy / drag.h)))
    if (to !== from) { const n = [...cur]; const [x] = n.splice(from, 1); n.splice(to, 0, x); setList(n) }
    setDrag({ ...drag, dy })
  }
  const up = () => setDrag(null)
  const moveBy = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; setList(n) }

  async function save() {
    setBusy(true)
    const changed = list.map((s, i) => ({ id: s.id, sort_order: i + 1, old: s.sort_order })).filter(x => x.sort_order !== x.old)
    const res = await Promise.all(changed.map(x => supabase.from('shops').update({ sort_order: x.sort_order }).eq('id', x.id)))
    setBusy(false)
    const e = res.find(r => r.error)?.error
    if (e) return setErr('Не получилось: ' + e.message)
    onClose('Порядок сохранён')
  }
  return (
    <Sheet title="Порядок по маршруту" subtitle="Потяни за ручку справа. Так магазины будут идти во вкладке «День»" onClose={() => onClose()}
      actions={<><button className="btn btn-secondary" onClick={() => onClose()}>Отмена</button><button className="btn btn-primary" disabled={busy} onClick={save}>Сохранить</button></>}>
      <div className="group" style={{ userSelect:'none' }}>
        {list.map((s, i) => {
          const me = drag?.id === s.id
          const off = me ? drag.dy - (i - drag.startIdx) * drag.h : 0
          return (
            <div key={s.id} className="row" style={{ position:'relative', zIndex: me ? 2 : 0, transform: me ? `translateY(${off}px)` : 'none',
              background: me ? 'var(--surface-3)' : undefined, transition: me ? 'none' : 'transform .15s var(--ease)' }}>
              <span className="faint num" style={{ width:24 }}>{i + 1}</span>
              <span className="row-main row-title">{s.name}</span>
              <button className="icon-btn" aria-label={`Поднять ${s.name}`} onClick={() => moveBy(i, -1)} disabled={i === 0} style={{ opacity: i === 0 ? .3 : 1 }}><ChevronUp size={18} /></button>
              <span className="icon-btn" aria-label={`Перетащить ${s.name}`} style={{ touchAction:'none', cursor:'grab' }}
                onPointerDown={e => down(e, s.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><GripVertical size={20} /></span>
            </div>
          )
        })}
      </div>
      <Err text={err} />
    </Sheet>
  )
}

// ── Резервная копия ───────────────────────────────────────────────────
function BackupSection() {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('')
  async function download() {
    setBusy(true); setMsg('')
    try {
      const tables = ['profiles', 'shops', 'days', 'sales', 'payments', 'expenses', 'materials', 'expense_templates']
      const out = { made_at: new Date().toISOString() }
      for (const t of tables) out[t] = await fetchAll(() => supabase.from(t).select('*').order('id'))
      const h = await supabase.from('handovers').select('*'); if (!h.error) out.handovers = h.data
      const name = `lepeshki-${new Date().toISOString().slice(0, 10)}.json`
      const file = new File([JSON.stringify(out)], name, { type: 'application/json' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name })
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
      setMsg(`Готово: ${out.days.length} дней, ${out.sales.length} продаж`)
    } catch (e) { if (e?.name !== 'AbortError') setMsg('Не получилось: ' + (e.message || e)) }
    setBusy(false)
  }
  return (
    <>
      <div className="section-label">Резервная копия</div>
      <div className="card">
        <div className="muted" style={{ fontSize:14 }}>Раз в неделю копия всех данных сохраняется автоматически. Можно скачать копию и себе — например, в «Файлы» или отправить в WhatsApp.</div>
        <button className="btn btn-secondary btn-block" style={{ marginTop:12 }} disabled={busy} onClick={download}><Download size={16} /> {busy ? 'Собираю…' : 'Скачать копию данных'}</button>
        {msg && <div className="muted" style={{ fontSize:13, marginTop:8 }}>{msg}</div>}
      </div>
    </>
  )
}

// ── Напоминания на телефон ────────────────────────────────────────────
function PushSection() {
  const { isOwner } = useAuth()
  const [st, setSt] = useState('loading'), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { pushStatus().then(setSt).catch(() => setSt('unsupported')) }, [])
  const text = isOwner ? 'В 20:00 — сколько магазинов сегодня не внесено и у кого долг дольше 3 дней' : 'В 20:00, если какие-то твои магазины сегодня не внесены'
  async function toggle() {
    setBusy(true); setErr('')
    try { st === 'on' ? await disablePush() : await enablePush(); setSt(await pushStatus()) }
    catch (e) { setErr(e.message || String(e)) }
    setBusy(false)
  }
  let body
  if (st === 'unsupported') body = isIOS() && !isStandalone()
    ? <div className="muted" style={{ fontSize:14 }}>На iPhone напоминания работают, только если открыть приложение с экрана «Домой»: Safari → «Поделиться» → «На экран Домой».</div>
    : <div className="muted" style={{ fontSize:14 }}>На этом устройстве напоминания не поддерживаются.</div>
  else if (st === 'denied') body = <div className="muted" style={{ fontSize:14 }}>Уведомления запрещены. Разреши их в настройках телефона: Настройки → Уведомления → Лепёшки.</div>
  else body = (
    <>
      <div className="muted" style={{ fontSize:14 }}>{text}</div>
      <button className={'btn btn-block ' + (st === 'on' ? 'btn-secondary' : 'btn-primary')} style={{ marginTop:12 }} disabled={busy || st === 'loading'} onClick={toggle}>
        {st === 'on' ? <><BellOff size={16} /> Выключить напоминания</> : <><Bell size={16} /> Включить напоминания</>}
      </button>
      {st === 'on' && <div className="pos" style={{ fontSize:13, marginTop:8 }}>Напоминания включены на этом телефоне</div>}
    </>
  )
  return (
    <>
      <div className="section-label">Напоминания</div>
      <div className="card">{body}<Err text={err} /></div>
    </>
  )
}
