import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/400-italic.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'

// The style stops the motion of "Working" while the user works in a different app.
const showActivity = () =>
  document.documentElement.classList.toggle('inactive', !document.hasFocus())
window.addEventListener('focus', showActivity)
window.addEventListener('blur', showActivity)
showActivity()

createRoot(document.getElementById('root')!).render(<App />)
