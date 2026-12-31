import './layers.css'
import './index.css'
import './themes'
import { createElement, lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

if (location.pathname === '/llm') {
  history.replaceState(history.state, '', '/llm/' + location.search + location.hash)
}

const page = location.pathname === '/llm/'
  ? <Suspense fallback={null}>{createElement(lazy(() => import('./ollb/OllbApp')))}</Suspense>
  : <App />

createRoot(document.getElementById('root')!).render(
  <StrictMode>{page}</StrictMode>,
)
