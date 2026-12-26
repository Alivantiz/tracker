import { useState } from 'react'
import { CalendarDays, Wallet, BarChart3, History, Settings2, User, Package } from 'lucide-react'
import { AuthProvider, LoginScreen, useAuth } from './auth'
import { Loading, ErrorBox, SaveIndicator } from './ui'
import DayView from './components/DayView'
import DebtsView from './components/DebtsView'
import ReportView from './components/ReportView'
import HistoryView from './components/HistoryView'
import SettingsView from './components/SettingsView'
import WarehouseView from './components/WarehouseView'

const OWNER_TABS = [
  { key:'day',      Icon: CalendarDays, label:'День' },
  { key:'debts',    Icon: Wallet,       label:'Долги' },
  { key:'stock',    Icon: Package,      label:'Склад' },
  { key:'report',   Icon: BarChart3,    label:'Отчёт' },
  { key:'history',  Icon: History,      label:'История' },
  { key:'settings', Icon: Settings2,    label:'Ещё' },
]
const COURIER_TABS = [
  { key:'day',      Icon: CalendarDays, label:'День' },
  { key:'debts',    Icon: Wallet,       label:'Долги' },
  { key:'settings', Icon: User,         label:'Профиль' },
]

function Shell() {
  const { loading, session, profile, error, isOwner, retry, signOut } = useAuth()
  const [tab, setTab] = useState('day')

  if (loading) return <Loading />
  if (!session) return <LoginScreen />
  if (error || !profile) return (
    <div>
      <ErrorBox error={error || 'Профиль не найден'} onRetry={retry} />
      <div style={{ textAlign:'center' }}><button className="link" onClick={signOut}>Выйти</button></div>
    </div>
  )

  const tabs = isOwner ? OWNER_TABS : COURIER_TABS
  return (
    <div style={{ minHeight:'100vh' }}>
      <SaveIndicator />
      {tab === 'day'      && <DayView key={profile.id} />}
      {tab === 'debts'    && <DebtsView />}
      {tab === 'stock'    && isOwner && <WarehouseView />}
      {tab === 'report'   && isOwner && <ReportView />}
      {tab === 'history'  && isOwner && <HistoryView />}
      {tab === 'settings' && <SettingsView />}
      <nav className="nav">
        {tabs.map(t => (
          <button key={t.key} className={`nav-btn ${tab === t.key ? 'active' : ''}`} onClick={() => { setTab(t.key); window.scrollTo(0, 0) }}>
            <t.Icon size={22} strokeWidth={tab === t.key ? 1.9 : 1.5} />{t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

export default function App() {
  return <AuthProvider><Shell /></AuthProvider>
}
