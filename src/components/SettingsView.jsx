import { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../auth'
import { ErrorBox, Modal } from '../ui'

export default function SettingsView() {
  const { isOwner } = useAuth()
  if (!isOwner) return <CourierSettings />
  return <OwnerSettings />
}

function OwnerSettings() {
  const [staff, setStaff]                 = useState([])
  const [loadError, setLoadError]         = useState(null)
  const [reloadKey, setReloadKey]         = useState(0)
  const [shops, setShops]                 = useState([])
  const [categories, setCategories]       = useState([])
  const [materials, setMaterials]         = useState([])
  const [expTemplates, setExpTemplates]   = useState([])
  const [newShop, setNewShop]             = useState('')
  const [newCat, setNewCat]               = useState('')
  const [editShop, setEditShop]           = useState(null)
  const [editMat, setEditMat]             = useState(null)
  const [editTpl, setEditTpl]             = useState(null)
  const [newMat, setNewMat]               = useState({ name:'', unit:'шт', price_per_unit:'' })
  const [newTpl, setNewTpl]               = useState({ name:'', amount:'', category:'Расходы' })
  const [loading, setLoading]             = useState(true)
  const [toast, setToast]                 = useState('')

  useEffect(() => {
    async function load() {
      const res = await Promise.all([
        supabase.from('shops').select('*').order('sort_order'),
        supabase.from('expense_categories').select('*').order('name'),
        supabase.from('materials').select('*').order('sort_order'),
        supabase.from('expense_templates').select('*').order('sort_order'),
        supabase.from('profiles').select('*').order('created_at'),
      ])
      const err = res.find(r => r.error)?.error
      if (err) { setLoadError(err); setLoading(false); return }
      const [{ data: sh }, { data: cats }, { data: mats }, { data: tpls }, { data: people }] = res
      setLoadError(null)
      setStaff(people || [])
      setShops(sh || [])
      setCategories(cats || [])
      setMaterials(mats || [])
      setExpTemplates(tpls || [])
      setLoading(false)
    }
    load()
  }, [reloadKey])

  function showToast(msg) { setToast(msg); setTimeout(() => setToast(''), 2000) }

  // ── Shops ──
  async function addShop() {
    const name = newShop.trim()
    if (!name) return
    const maxOrder = shops.reduce((a, s) => Math.max(a, s.sort_order || 0), 0)
    const { data } = await supabase.from('shops').insert({ name, default_price: 0, sort_order: maxOrder + 1 }).select().single()
    if (data) { setShops(prev => [...prev, data]); setNewShop(''); showToast('Магазин добавлен') }
  }
  async function saveShopEdit() {
    if (!editShop?.name.trim()) return
    const upd = { name: editShop.name, default_price: parseFloat(editShop.default_price) || 0, courier_id: editShop.courier_id || null }
    const { error } = await supabase.from('shops').update(upd).eq('id', editShop.id)
    if (error) { showToast('Ошибка: ' + error.message); return }
    setShops(prev => prev.map(s => s.id === editShop.id ? { ...s, ...upd } : s))
    setEditShop(null); showToast('Сохранено')
  }
  async function deleteShop(id) {
    if (!confirm('Удалить магазин? Данные сохранятся в истории.')) return
    await supabase.from('shops').delete().eq('id', id)
    setShops(prev => prev.filter(s => s.id !== id)); showToast('Удалено')
  }

  // ── Categories ──
  async function addCat() {
    const name = newCat.trim()
    if (!name || categories.find(c => c.name === name)) return
    const { data } = await supabase.from('expense_categories').insert({ name }).select().single()
    if (data) { setCategories(prev => [...prev, data]); setNewCat(''); showToast('Категория добавлена') }
  }
  async function deleteCat(id) {
    const cat = categories.find(c => c.id === id)
    if (cat?.is_default && !confirm('Стандартная категория. Удалить?')) return
    await supabase.from('expense_categories').delete().eq('id', id)
    setCategories(prev => prev.filter(c => c.id !== id)); showToast('Удалено')
  }

  // ── Materials ──
  async function addMaterial() {
    const name = newMat.name.trim()
    if (!name) return
    const maxOrder = materials.reduce((a, m) => Math.max(a, m.sort_order || 0), 0)
    const { data } = await supabase.from('materials').insert({
      name, unit: newMat.unit || 'шт',
      price_per_unit: parseFloat(newMat.price_per_unit) || 0,
      sort_order: maxOrder + 1
    }).select().single()
    if (data) { setMaterials(prev => [...prev, data]); setNewMat({ name:'', unit:'шт', price_per_unit:'' }); showToast('Материал добавлен') }
  }
  async function saveMatEdit() {
    if (!editMat?.name.trim()) return
    await supabase.from('materials').update({ name: editMat.name, unit: editMat.unit, price_per_unit: parseFloat(editMat.price_per_unit) || 0 }).eq('id', editMat.id)
    setMaterials(prev => prev.map(m => m.id === editMat.id ? { ...m, ...editMat, price_per_unit: parseFloat(editMat.price_per_unit) || 0 } : m))
    setEditMat(null); showToast('Сохранено')
  }
  async function deleteMaterial(id) {
    await supabase.from('materials').delete().eq('id', id)
    setMaterials(prev => prev.filter(m => m.id !== id)); showToast('Удалено')
  }

  // ── Expense templates ──
  async function addTemplate() {
    const name = newTpl.name.trim()
    if (!name) return
    const maxOrder = expTemplates.reduce((a, t) => Math.max(a, t.sort_order || 0), 0)
    const { data } = await supabase.from('expense_templates').insert({
      name, amount: parseFloat(newTpl.amount) || 0,
      category: newTpl.category || 'Расходы',
      sort_order: maxOrder + 1
    }).select().single()
    if (data) { setExpTemplates(prev => [...prev, data]); setNewTpl({ name:'', amount:'', category:'Расходы' }); showToast('Шаблон добавлен') }
  }
  async function saveTplEdit() {
    if (!editTpl?.name.trim()) return
    await supabase.from('expense_templates').update({
      name: editTpl.name, amount: parseFloat(editTpl.amount) || 0, category: editTpl.category
    }).eq('id', editTpl.id)
    setExpTemplates(prev => prev.map(t => t.id === editTpl.id ? { ...t, ...editTpl, amount: parseFloat(editTpl.amount) || 0 } : t))
    setEditTpl(null); showToast('Сохранено')
  }
  async function deleteTemplate(id) {
    await supabase.from('expense_templates').delete().eq('id', id)
    setExpTemplates(prev => prev.filter(t => t.id !== id)); showToast('Удалено')
  }

  const CAT_OPTIONS = ['Расходы', 'Зарплата', 'Закупы']
  const CAT_COLOR = { 'Расходы': 'var(--orange)', 'Зарплата': 'var(--blue)', 'Закупы': 'var(--purple)' }

  const couriers = staff.filter(p => p.role === 'courier')
  if (loadError) return <ErrorBox error={loadError} onRetry={() => { setLoading(true); setReloadKey(k => k + 1) }} />
  if (loading) return (
    <div className="page" style={{ display:'flex', alignItems:'center', justifyContent:'center', minHeight:'60vh' }}>
      <div className="spinner" />
    </div>
  )

  return (
    <div className="page fade-in">
      {toast && (
        <div style={{ position:'fixed', top:20, left:'50%', transform:'translateX(-50%)', background:'#22543d', color:'#fff', padding:'8px 20px', borderRadius:20, fontSize:13, fontWeight:600, zIndex:200, whiteSpace:'nowrap' }}>
          {toast}
        </div>
      )}
      <div className="header"><div style={{ fontSize:20, fontWeight:800 }}>Настройки</div></div>

      <div style={{ padding:'16px 16px 80px' }}>

        <PeopleSection staff={staff} shops={shops} onChanged={() => setReloadKey(k => k + 1)} showToast={showToast} />

        {/* ── Магазины ── */}
        <STitle>🏪 Магазины</STitle>
        {shops.map(s => (
          <div className="card" key={s.id}>
            {editShop?.id === s.id ? (
              <div>
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:8 }}>
                  <div><Lbl>Название</Lbl>
                    <input className="input" value={editShop.name}
                      onChange={e => setEditShop({ ...editShop, name: e.target.value })}
                      onKeyDown={e => e.key==='Enter' && saveShopEdit()} autoFocus />
                  </div>
                  <div><Lbl>Цена по умолч. (₸)</Lbl>
                    <input className="input" type="number" inputMode="decimal"
                      value={editShop.default_price || ''} placeholder="350"
                      onChange={e => setEditShop({ ...editShop, default_price: e.target.value })} />
                  </div>
                </div>
                {couriers.length > 0 && (
                  <div style={{ marginBottom:8 }}><Lbl>Кто возит</Lbl>
                    <select className="select" value={editShop.courier_id || ''} onChange={e => setEditShop({ ...editShop, courier_id: e.target.value })}>
                      <option value="">Я сам</option>
                      {couriers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                )}
                <Row2><Btn color="var(--green)" onClick={saveShopEdit}>Сохранить</Btn><Btn onClick={() => setEditShop(null)}>Отмена</Btn></Row2>
              </div>
            ) : (
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:14, fontWeight:700 }}>{s.name}</div>
                  {couriers.length > 0 && <div style={{ fontSize:11, color:'var(--muted)', marginTop:1 }}>🚚 {couriers.find(c => c.id === s.courier_id)?.name || 'Я сам'}</div>}
                  <div style={{ fontSize:12, color:'var(--muted)', marginTop:2 }}>
                    Цена: <span style={{ color: s.default_price ? 'var(--accent)' : 'var(--muted)', fontWeight:700 }}>
                      {s.default_price ? s.default_price + ' ₸' : 'не задана'}
                    </span>
                  </div>
                </div>
                <button onClick={() => setEditShop({ id:s.id, name:s.name, default_price: s.default_price || '', courier_id: s.courier_id || '' })} style={ib('var(--accent)')}>✏️</button>
                <button onClick={() => deleteShop(s.id)} style={ib('var(--red)')}>🗑</button>
              </div>
            )}
          </div>
        ))}
        <div style={{ display:'flex', gap:8, marginBottom:4 }}>
          <input className="input" value={newShop} onChange={e => setNewShop(e.target.value)}
            onKeyDown={e => e.key==='Enter' && addShop()} placeholder="Название нового магазина" style={{ flex:1 }} />
          <button className="btn btn-primary" onClick={addShop} style={{ padding:'0 18px' }}>+</button>
        </div>

        {/* ── Шаблоны расходов ── */}
        <STitle style={{ marginTop:24 }}>💸 Шаблоны расходов</STitle>
        <div style={{ fontSize:12, color:'var(--muted)', marginBottom:10 }}>
          Сохрани типовые расходы — в день одним нажатием добавляются с нужной суммой
        </div>
        {expTemplates.map(t => (
          <div className="card" key={t.id}>
            {editTpl?.id === t.id ? (
              <div>
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:8 }}>
                  <div><Lbl>Название</Lbl>
                    <input className="input" value={editTpl.name}
                      onChange={e => setEditTpl({ ...editTpl, name: e.target.value })} autoFocus />
                  </div>
                  <div><Lbl>Сумма (₸)</Lbl>
                    <input className="input" type="number" inputMode="decimal"
                      value={editTpl.amount || ''}
                      onChange={e => setEditTpl({ ...editTpl, amount: e.target.value })} />
                  </div>
                  <div><Lbl>Раздел</Lbl>
                    <select className="select" value={editTpl.category}
                      onChange={e => setEditTpl({ ...editTpl, category: e.target.value })}>
                      {CAT_OPTIONS.map(c => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                </div>
                <Row2><Btn color="var(--green)" onClick={saveTplEdit}>Сохранить</Btn><Btn onClick={() => setEditTpl(null)}>Отмена</Btn></Row2>
              </div>
            ) : (
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <div style={{ flex:1 }}>
                  <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                    <div style={{ fontSize:14, fontWeight:700 }}>{t.name}</div>
                    <div style={{ fontSize:10, color: CAT_COLOR[t.category] || 'var(--muted)', background: `${CAT_COLOR[t.category]}20`, padding:'2px 7px', borderRadius:10, fontWeight:700 }}>
                      {t.category}
                    </div>
                  </div>
                  <div style={{ fontSize:12, color:'var(--muted)', marginTop:2 }}>
                    <span style={{ color:'var(--accent)', fontWeight:700 }}>{t.amount} ₸</span>
                  </div>
                </div>
                <button onClick={() => setEditTpl({ ...t })} style={ib('var(--accent)')}>✏️</button>
                <button onClick={() => deleteTemplate(t.id)} style={ib('var(--red)')}>🗑</button>
              </div>
            )}
          </div>
        ))}
        <div className="card" style={{ border:'1px dashed var(--border)', marginBottom:4 }}>
          <div style={{ fontSize:11, color:'var(--muted)', fontWeight:700, marginBottom:8 }}>Добавить шаблон</div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:8 }}>
            <div><Lbl>Название</Lbl>
              <input className="input" value={newTpl.name} placeholder="ЗП рабочему"
                onChange={e => setNewTpl(p => ({ ...p, name: e.target.value }))} />
            </div>
            <div><Lbl>Сумма (₸)</Lbl>
              <input className="input" type="number" inputMode="decimal" value={newTpl.amount} placeholder="5000"
                onChange={e => setNewTpl(p => ({ ...p, amount: e.target.value }))} />
            </div>
            <div><Lbl>Раздел</Lbl>
              <select className="select" value={newTpl.category}
                onChange={e => setNewTpl(p => ({ ...p, category: e.target.value }))}>
                {CAT_OPTIONS.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <button className="btn-primary" onClick={addTemplate} style={{ width:'100%' }}>+ Добавить</button>
        </div>

        {/* ── Справочник материалов ── */}
        <STitle style={{ marginTop:24 }}>📦 Справочник материалов</STitle>
        <div style={{ fontSize:12, color:'var(--muted)', marginBottom:10 }}>
          Укажи цену за единицу — при добавлении закупа просто выбираешь и вводишь количество
        </div>
        {materials.map(m => (
          <div className="card" key={m.id}>
            {editMat?.id === m.id ? (
              <div>
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:8 }}>
                  <div><Lbl>Название</Lbl>
                    <input className="input" value={editMat.name}
                      onChange={e => setEditMat({ ...editMat, name: e.target.value })} autoFocus />
                  </div>
                  <div><Lbl>Ед. изм.</Lbl>
                    <input className="input" value={editMat.unit}
                      onChange={e => setEditMat({ ...editMat, unit: e.target.value })} placeholder="мешок" />
                  </div>
                  <div><Lbl>Цена (₸)</Lbl>
                    <input className="input" type="number" inputMode="decimal"
                      value={editMat.price_per_unit || ''}
                      onChange={e => setEditMat({ ...editMat, price_per_unit: e.target.value })} />
                  </div>
                </div>
                <Row2><Btn color="var(--green)" onClick={saveMatEdit}>Сохранить</Btn><Btn onClick={() => setEditMat(null)}>Отмена</Btn></Row2>
              </div>
            ) : (
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:14, fontWeight:700 }}>{m.name}</div>
                  <div style={{ fontSize:12, color:'var(--muted)', marginTop:2 }}>
                    1 {m.unit} = <span style={{ color:'var(--accent)', fontWeight:700 }}>{m.price_per_unit} ₸</span>
                  </div>
                </div>
                <button onClick={() => setEditMat({ ...m })} style={ib('var(--accent)')}>✏️</button>
                <button onClick={() => deleteMaterial(m.id)} style={ib('var(--red)')}>🗑</button>
              </div>
            )}
          </div>
        ))}
        <div className="card" style={{ border:'1px dashed var(--border)', marginBottom:4 }}>
          <div style={{ fontSize:11, color:'var(--muted)', fontWeight:700, marginBottom:8 }}>Добавить материал</div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:8 }}>
            <div><Lbl>Название</Lbl>
              <input className="input" value={newMat.name} placeholder="Мука"
                onChange={e => setNewMat(p => ({ ...p, name: e.target.value }))} />
            </div>
            <div><Lbl>Ед. изм.</Lbl>
              <input className="input" value={newMat.unit} placeholder="мешок"
                onChange={e => setNewMat(p => ({ ...p, unit: e.target.value }))} />
            </div>
            <div><Lbl>Цена (₸)</Lbl>
              <input className="input" type="number" inputMode="decimal" value={newMat.price_per_unit} placeholder="8500"
                onChange={e => setNewMat(p => ({ ...p, price_per_unit: e.target.value }))} />
            </div>
          </div>
          <button className="btn-primary" onClick={addMaterial} style={{ width:'100%' }}>+ Добавить</button>
        </div>

        <AccountSection />
      </div>
    </div>
  )
}

function STitle({ children, style }) {
  return <div className="section-title" style={style}><span>{children}</span></div>
}
function Lbl({ children }) {
  return <div style={{ fontSize:9, color:'var(--label)', textTransform:'uppercase', letterSpacing:.8, fontWeight:700, marginBottom:3 }}>{children}</div>
}
function Btn({ children, onClick, color }) {
  return (
    <button onClick={onClick} style={{ flex:1, background: color || 'var(--bg2)', border: color ? 'none' : '1px solid var(--border)', borderRadius:8, color: color ? '#000' : 'var(--muted)', padding:9, fontWeight:700, cursor:'pointer' }}>
      {children}
    </button>
  )
}
function Row2({ children }) {
  return <div style={{ display:'flex', gap:8 }}>{children}</div>
}
function ib(color) {
  return { background:'none', border:'none', color, cursor:'pointer', fontSize:17, padding:'2px 5px', lineHeight:1 }
}

// ── Люди: развозчики ──────────────────────────────────────────────
function PeopleSection({ staff, shops, onChanged, showToast }) {
  const [assignFor, setAssignFor] = useState(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name:'', login:'', password:'' })
  const [editId, setEditId] = useState(null)
  const [editName, setEditName] = useState('')
  const [editLogin, setEditLogin] = useState('')
  const [pwFor, setPwFor] = useState(null)
  const [newPw, setNewPw] = useState('')

  async function add() {
    const login = form.login.trim().toLowerCase()
    if (!form.name.trim() || !/^[a-z0-9_.-]{3,}$/.test(login)) { showToast('Логин — латиницей, от 3 символов'); return }
    if (form.password.length < 6) { showToast('Пароль минимум 6 символов'); return }
    const { error } = await supabase.rpc('create_staff', { p_login: login, p_name: form.name.trim(), p_password: form.password })
    if (error) { showToast(error.message); return }
    setAdding(false); setForm({ name:'', login:'', password:'' }); showToast('Развозчик добавлен'); onChanged()
  }
  async function rename(p) {
    if (!editName.trim()) return
    const login = editLogin.trim().toLowerCase()
    if (login !== p.login) {
      if (!/^[a-z0-9_.-]{3,}$/.test(login)) { showToast('Логин — латиницей или цифрами, от 3 символов'); return }
      const { error } = await supabase.rpc('set_staff_login', { p_user: p.id, p_login: login })
      if (error) { showToast(error.message); return }
    }
    if (editName.trim() !== p.name) {
      const { error } = await supabase.from('profiles').update({ name: editName.trim() }).eq('id', p.id)
      if (error) { showToast(error.message); return }
    }
    setEditId(null); showToast(login !== p.login ? `Готово. Новый логин: ${login}` : 'Сохранено'); onChanged()
  }
  async function setPassword(id) {
    if (newPw.length < 6) { showToast('Пароль минимум 6 символов'); return }
    const { error } = await supabase.rpc('set_staff_password', { p_user: id, p_password: newPw })
    if (error) { showToast(error.message); return }
    setPwFor(null); setNewPw(''); showToast('Пароль изменён')
  }

  return (
    <>
      {assignFor && <AssignShops courier={assignFor} shops={shops} staff={staff} showToast={showToast}
        onClose={changed => { setAssignFor(null); if (changed) onChanged() }} />}
      <STitle>👥 Люди</STitle>
      {staff.map(p => (
        <div className="card" key={p.id}>
          {editId === p.id ? (
            <div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:8 }}>
                <div><Lbl>Имя</Lbl><input className="input" value={editName} autoFocus onChange={e => setEditName(e.target.value)} /></div>
                <div><Lbl>Логин</Lbl><input className="input" value={editLogin} autoCapitalize="none" autoCorrect="off" onChange={e => setEditLogin(e.target.value)} /></div>
              </div>
              <Row2><Btn color="var(--green)" onClick={() => rename(p)}>Сохранить</Btn><Btn onClick={() => setEditId(null)}>Отмена</Btn></Row2>
            </div>
          ) : (
            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:14, fontWeight:700 }}>{p.role === 'owner' ? '👑 ' : '🚚 '}{p.name}</div>
                <div style={{ fontSize:12, color:'var(--muted)', marginTop:2 }}>логин: <b>{p.login}</b> · {p.role === 'owner' ? 'владелец, видит всё' : 'видит только свои магазины'}</div>
              </div>
              <button onClick={() => { setEditId(p.id); setEditName(p.name); setEditLogin(p.login) }} style={ib('var(--accent)')}>✏️</button>
              <button onClick={() => { setPwFor(pwFor === p.id ? null : p.id); setNewPw('') }} style={ib('var(--blue)')}>🔑</button>
            </div>
          )}
          {p.role === 'courier' && editId !== p.id && (
            <button className="btn btn-ghost" style={{ width:'100%', marginTop:8, padding:9, fontSize:13 }} onClick={() => setAssignFor(p)}>
              🏪 Магазины: {shops.filter(s => s.courier_id === p.id).length} — выбрать
            </button>
          )}
          {pwFor === p.id && (
            <div style={{ display:'flex', gap:8, marginTop:8 }}>
              <input className="input" placeholder="Новый пароль (от 6 цифр)" inputMode="numeric" value={newPw} onChange={e => setNewPw(e.target.value)} />
              <Btn color="var(--green)" onClick={() => setPassword(p.id)}>Задать</Btn>
            </div>
          )}
        </div>
      ))}
      {adding ? (
        <div className="card" style={{ border:'1px dashed var(--border)' }}>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:8 }}>
            <div><Lbl>Имя</Lbl><input className="input" value={form.name} placeholder="Ерлан" onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></div>
            <div><Lbl>Логин</Lbl><input className="input" value={form.login} placeholder="erlan" autoCapitalize="none" onChange={e => setForm(f => ({ ...f, login: e.target.value }))} /></div>
            <div><Lbl>Пароль</Lbl><input className="input" value={form.password} placeholder="123456" inputMode="numeric" onChange={e => setForm(f => ({ ...f, password: e.target.value }))} /></div>
          </div>
          <Row2><Btn color="var(--green)" onClick={add}>Добавить</Btn><Btn onClick={() => setAdding(false)}>Отмена</Btn></Row2>
        </div>
      ) : (
        <button className="btn btn-ghost" style={{ width:'100%', marginBottom:4 }} onClick={() => setAdding(true)}>+ Добавить развозчика</button>
      )}
      <div style={{ fontSize:12, color:'var(--muted)', margin:'6px 2px 20px' }}>
        Чтобы закрепить магазин за развозчиком — нажми ✏️ у магазина ниже и выбери «Кто возит».
      </div>
    </>
  )
}

// ── Мой аккаунт: смена пароля и выход ─────────────────────────────
function AccountSection() {
  const { profile, signOut } = useAuth()
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  async function change() {
    if (pw.length < 6) { setMsg('Минимум 6 символов'); return }
    const { error } = await supabase.auth.updateUser({ password: pw })
    setMsg(error ? 'Ошибка: ' + error.message : 'Пароль изменён ✓'); if (!error) setPw('')
  }
  return (
    <>
      <STitle style={{ marginTop:24 }}>🔐 Мой аккаунт</STitle>
      <div className="card">
        <div style={{ fontSize:14, fontWeight:700, marginBottom:2 }}>{profile?.name}</div>
        <div style={{ fontSize:12, color:'var(--muted)', marginBottom:10 }}>логин: <b>{profile?.login}</b></div>
        <Lbl>Новый пароль</Lbl>
        <div style={{ display:'flex', gap:8, marginBottom:6 }}>
          <input className="input" type="password" inputMode="numeric" value={pw} onChange={e => setPw(e.target.value)} placeholder="от 6 символов" />
          <Btn color="var(--accent)" onClick={change}>Сменить</Btn>
        </div>
        {msg && <div style={{ fontSize:12, color: msg.includes('✓') ? 'var(--green)' : 'var(--red)' }}>{msg}</div>}
      </div>
      <button className="btn btn-ghost" style={{ width:'100%', color:'var(--red)', marginTop:4 }} onClick={() => confirm('Выйти из аккаунта?') && signOut()}>Выйти</button>
    </>
  )
}

function CourierSettings() {
  return (
    <div className="page fade-in">
      <div className="header"><div style={{ fontSize:20, fontWeight:800 }}>Профиль</div></div>
      <div style={{ padding:'0 16px 80px' }}><AccountSection /></div>
    </div>
  )
}

// Выбор магазинов развозчика галочками
function AssignShops({ courier, shops, staff, onClose, showToast }) {
  const [sel, setSel] = useState(() => new Set(shops.filter(s => s.courier_id === courier.id).map(s => s.id)))
  const [busy, setBusy] = useState(false)
  const nameOf = id => staff.find(p => p.id === id)?.name
  function toggle(id) { setSel(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n }) }
  async function save() {
    setBusy(true)
    const add = shops.filter(s => sel.has(s.id) && s.courier_id !== courier.id).map(s => s.id)
    const remove = shops.filter(s => !sel.has(s.id) && s.courier_id === courier.id).map(s => s.id)
    const r1 = add.length ? await supabase.from('shops').update({ courier_id: courier.id }).in('id', add) : {}
    const r2 = remove.length ? await supabase.from('shops').update({ courier_id: null }).in('id', remove) : {}
    setBusy(false)
    const err = r1.error || r2.error
    if (err) { showToast('Ошибка: ' + err.message); return }
    showToast('Сохранено'); onClose(true)
  }
  return (
    <Modal onClose={() => onClose(false)}>
      <div style={{ fontSize:17, fontWeight:800, marginBottom:4 }}>Магазины: {courier.name}</div>
      <div style={{ fontSize:12, color:'var(--muted)', marginBottom:12 }}>Отметь, какие магазины он возит. Выбрано: {sel.size}</div>
      <div style={{ marginBottom:14 }}>
        {shops.map(s => {
          const other = s.courier_id && s.courier_id !== courier.id ? nameOf(s.courier_id) : null
          return (
            <label key={s.id} className="plain-row" style={{ cursor:'pointer' }}>
              <span>{s.name}{other && <span style={{ fontSize:11, color:'var(--muted)' }}> · сейчас у {other}</span>}</span>
              <input type="checkbox" checked={sel.has(s.id)} onChange={() => toggle(s.id)} style={{ width:20, height:20, accentColor:'#f5a623' }} />
            </label>
          )
        })}
      </div>
      <div style={{ display:'flex', gap:8, position:'sticky', bottom:0, background:'var(--bg2)', paddingTop:8 }}>
        <button className="btn btn-ghost" style={{ flex:1 }} onClick={() => onClose(false)}>Отмена</button>
        <button className="btn btn-primary" style={{ flex:2 }} disabled={busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
      </div>
    </Modal>
  )
}
