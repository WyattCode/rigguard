import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Guide } from './Guide'
import './styles.css'

// The same bundle draws the main window and the small access guide.
const guide = location.hash === '#guide'
if (guide) {
  document.body.classList.add('guide')
  // Told apart from the main window in the Window menu and by a screen reader.
  document.title = 'iSweep 授权引导'
}
createRoot(document.getElementById('root')!).render(guide ? <Guide /> : <App />)
