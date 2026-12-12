import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { registerSW } from './push'
registerSW()

// Отмечаем, когда открыта клавиатура (фокус в текстовом поле)
const isText = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'date'].includes(el.type)))
let kbTimer
document.addEventListener('focusin', e => { if (isText(e.target)) { clearTimeout(kbTimer); document.body.classList.add('kb') } })
document.addEventListener('focusout', () => { kbTimer = setTimeout(() => { if (!isText(document.activeElement)) document.body.classList.remove('kb') }, 150) })

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
