import { useState } from 'react'
import { AuthProvider, LoginScreen, useAuth } from './auth'
import { Loading, ErrorBox, SaveIndicator } from './ui'
import DayView from './components/DayView'
import DebtsView from './components/DebtsView'
import ReportView from './components/ReportView'
import HistoryView from './components/HistoryView'
import SettingsView from './components/SettingsView'

const OWNER_TABS = [
  { key:'day',      icon:'📋', label:'День' },
  { key:'debts',    icon:'💳', label:'Долги' },
  { key:'report',   icon:'📊', label:'Отчёт' },
  { key:'history',  icon:'📅', label:'История' },
  { key:'settings', icon:'⚙️', label:'Ещё' },
]
const COURIER_TABS = [
  { key:'day',      icon:'📋', label:'День' },
  { key:'debts',    icon:'💳', label:'Долги' },
  { key:'settings', icon:'👤', label:'Профиль' },
]

function Shell() {
  const { loading, session, profile, error, isOwner, retry, signOut } = useAuth()
  const [tab, setTab] = useState('day')

  if (loading) return <Loading />
  if (!session) return <LoginScreen />
  if (error || !profile) return (
    <div>
      <ErrorBox error={error || 'Профиль не найден'} onRetry={retry} />
      <div style={{ textAlign:'center' }}><button className="link-btn" onClick={signOut}>Выйти</button></div>
    </div>
  )

  const tabs = isOwner ? OWNER_TABS : COURIER_TABS
  return (
    <div style={{ maxWidth:480, margin:'0 auto', minHeight:'100vh' }}>
      <SaveIndicator />
      {tab === 'day'      && <DayView key={profile.id} />}
      {tab === 'debts'    && <DebtsView />}
      {tab === 'report'   && isOwner && <ReportView />}
      {tab === 'history'  && isOwner && <HistoryView />}
      {tab === 'settings' && <SettingsView />}
      <nav className="nav">
        {tabs.map(t => (
          <button key={t.key} className={`nav-btn ${tab === t.key ? 'active' : ''}`} onClick={() => { setTab(t.key); window.scrollTo(0, 0) }}>
            <span className="icon">{t.icon}</span>{t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

export default function App() {
  return <AuthProvider><Shell /></AuthProvider>
}
