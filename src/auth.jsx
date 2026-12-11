import { createContext, useContext, useEffect, useState } from 'react'
import { supabase, loginToEmail } from './supabase'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, session: null, profile: null, error: null })

  async function loadProfile(session) {
    if (!session) { setState({ loading: false, session: null, profile: null, error: null }); return }
    const { data, error } = await supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle()
    if (error) { setState({ loading: false, session, profile: null, error }); return }
    setState({ loading: false, session, profile: data, error: data ? null : new Error('Профиль не найден') })
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => loadProfile(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') loadProfile(session)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const value = {
    ...state,
    isOwner: state.profile?.role === 'owner',
    retry: () => { setState(s => ({ ...s, loading: true })); supabase.auth.getSession().then(({ data }) => loadProfile(data.session)) },
    signOut: () => supabase.auth.signOut(),
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export function LoginScreen() {
  const [login, setLogin] = useState(localStorage.getItem('lepeshki-last-login') || '')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function submit() {
    if (!login.trim() || !pw) return
    setBusy(true); setErr('')
    const { error } = await supabase.auth.signInWithPassword({ email: loginToEmail(login), password: pw })
    setBusy(false)
    if (error) {
      setErr(/invalid/i.test(error.message) ? 'Неверный логин или пароль'
        : /fetch|network/i.test(error.message) ? 'Нет связи. Проверь интернет.' : error.message)
    } else {
      localStorage.setItem('lepeshki-last-login', login.trim().toLowerCase())
    }
  }

  return (
    <div style={{ minHeight:'100vh', display:'flex', flexDirection:'column', justifyContent:'center', padding:'32px 24px', maxWidth:400, margin:'0 auto' }}>
      <img src="/apple-touch-icon.png" alt="" width="56" height="56" style={{ borderRadius:14, marginBottom:20 }} />
      <div className="title">Лепёшки</div>
      <div className="muted" style={{ marginTop:4, marginBottom:28 }}>Учёт развоза по магазинам</div>
      <form onSubmit={e => { e.preventDefault(); submit() }} className="form-grid">
        <label className="field"><span className="field-label">Логин</span>
          <input className="input" value={login} autoCapitalize="none" autoCorrect="off" autoComplete="username" onChange={e => setLogin(e.target.value)} /></label>
        <label className="field"><span className="field-label">Пароль</span>
          <input className="input" type="password" value={pw} inputMode="numeric" autoComplete="current-password" onChange={e => setPw(e.target.value)}
            style={err ? { borderColor:'var(--neg)' } : undefined} /></label>
        {err && <div className="neg" style={{ fontSize:14 }}>{err}</div>}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy} style={{ marginTop:8 }}>{busy ? 'Вход…' : 'Войти'}</button>
      </form>
    </div>
  )
}
