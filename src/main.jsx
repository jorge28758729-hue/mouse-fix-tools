import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import MonitorPopover from './components/MonitorPopover.jsx'
import FloatingTopBar from './components/FloatingTopBar.jsx'
import WeatherPopover from './components/WeatherPopover.jsx'

// Catch global errors for debugging black screen
window.onerror = (msg, url, line) => {
  console.error(`GLOBAL ERROR: ${msg} at ${url}:${line}`);
};

const isPopover = window.location.hash.startsWith('#/popover');
const isTopbar = window.location.hash.startsWith('#/topbar');
const isWeather = window.location.hash.startsWith('#/weather');
if (isPopover || isTopbar || isWeather) {
  document.documentElement.classList.add('popover-mode');
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isPopover ? <MonitorPopover /> : isTopbar ? <FloatingTopBar /> : isWeather ? <WeatherPopover /> : <App />}
  </StrictMode>,
)
