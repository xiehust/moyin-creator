// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import { AuthGate } from './components/AuthGate'
import './index.css'

// 各 store 在模块加载时就开始读取数据，所以登录成功后才加载 App
const App = lazy(() => import('./App'))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>
      <Suspense fallback={null}>
        <App />
      </Suspense>
    </AuthGate>
  </React.StrictMode>,
)

// Use contextBridge (only available in Electron)
if (window.ipcRenderer) {
  window.ipcRenderer.on('main-process-message', (_event, message) => {
    console.log(message)
  })
}
