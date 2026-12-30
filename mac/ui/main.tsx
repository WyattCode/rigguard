import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startGlass } from './glass'
import { Guide } from './Guide'
import { Settings } from './Settings'
import './styles.css'

// The same bundle draws the main window, the small access guide and the Settings window.
const view = location.hash === '#guide' ? 'guide' : location.hash === '#settings' ? 'settings' : 'main'
if (view !== 'main') document.body.classList.add(view)
// Told apart from the main window in the Window menu and by a screen reader.
if (view === 'guide') document.title = 'iSweep 授权引导'
if (view === 'settings') document.title = 'iSweep 设置'
startGlass()
createRoot(document.getElementById('root')!).render(view === 'guide' ? <Guide /> : view === 'settings' ? <Settings /> : <App />)
