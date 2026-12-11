import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { AuthProvider } from './contexts/AuthContext.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { initLiquidGlass } from './utils/liquidGlass.js'
import { initGlassUI } from './glass/engine.js'
import { registerSW } from 'virtual:pwa-register'
import { Capacitor } from '@capacitor/core'

// Web / ana ekran uygulaması: yeni sürüm yayınlanınca beklemeden yüklenip sayfa yenilenir.
// Uygulamaya her dönüldüğünde (ve saatte bir) güncelleme kontrol edilir.
if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (!reg) return
      const check = () => { if (navigator.onLine) reg.update().catch(() => {}) }
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
      setInterval(check, 60 * 60 * 1000)
    }
  })
}

// WebGL2 varsa uygulama geneli gerçek Liquid Glass; yoksa eski SVG/CSS cam
if (!initGlassUI()) initLiquidGlass()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)
