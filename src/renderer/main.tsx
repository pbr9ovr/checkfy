import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/tokens.css'
import './styles/base.css'

const root = document.getElementById('root')
if (root === null) {
  throw new Error('CHECKFY root element is missing')
}
createRoot(root).render(<App />)
