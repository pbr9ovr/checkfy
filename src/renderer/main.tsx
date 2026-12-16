import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyViewLook } from './view'
import './styles/tokens.css'
import './styles/base.css'
import './styles/glass.css'

const root = document.getElementById('root')
if (root === null) {
  throw new Error('CHECKFY root element is missing')
}
applyViewLook(document.documentElement, location.hash)
createRoot(root).render(<App />)
