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
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', minHeight:'100vh', padding:32, gap:24 }}>
      <div style={{ fontSize:52 }}>🫓</div>
      <div style={{ fontSize:24, fontWeight:800, color:'var(--accent)' }}>Лепёшки</div>
      <form onSubmit={e => { e.preventDefault(); submit() }} style={{ width:'100%', maxWidth:320, display:'flex', flexDirection:'column', gap:12 }}>
        <input className="input" placeholder="Логин" value={login} autoCapitalize="none" autoCorrect="off"
          autoComplete="username" onChange={e => setLogin(e.target.value)}
          style={{ textAlign:'center', fontSize:18, padding:13 }} />
        <input className="input" type="password" placeholder="Пароль" value={pw} inputMode="numeric"
          autoComplete="current-password" onChange={e => setPw(e.target.value)}
          style={{ textAlign:'center', fontSize:18, padding:13, borderColor: err ? 'var(--red)' : undefined }} />
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ width:'100%', fontSize:16, padding:14, opacity: busy ? .6 : 1 }}>
          {busy ? 'Вход…' : 'Войти'}
        </button>
        {err && <div style={{ textAlign:'center', color:'var(--red)', fontSize:13 }}>{err}</div>}
      </form>
    </div>
  )
}
