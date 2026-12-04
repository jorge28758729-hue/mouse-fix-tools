import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import MonitorPopover from './components/MonitorPopover.jsx'

// Catch global errors for debugging black screen
window.onerror = (msg, url, line) => {
  console.error(`GLOBAL ERROR: ${msg} at ${url}:${line}`);
};

const isPopover = window.location.hash.startsWith('#/popover');
if (isPopover) {
  document.documentElement.classList.add('popover-mode');
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isPopover ? <MonitorPopover /> : <App />}
  </StrictMode>,
)
