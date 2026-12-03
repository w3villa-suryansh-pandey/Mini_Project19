import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { BrowserRouter } from 'react-router-dom'
import { applyTheme } from './services/theme.js'
import { hasCachedAdminSession, hasCachedUserSession } from './services/api.js'

let initialTheme = hasCachedUserSession() || hasCachedAdminSession() ? 'dark' : 'light'
try {
  if (window.localStorage.getItem('w3-theme') === 'dark') initialTheme = 'dark'
} catch {
  // An authenticated session still selects dark mode when local storage is unavailable.
}
applyTheme(initialTheme)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
