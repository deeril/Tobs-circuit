import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import './redesign.css'
import { registerNotificationServiceWorker } from './browser-notifications.js'

if ('serviceWorker' in navigator) {
  registerNotificationServiceWorker().catch(error => {
    console.error('Could not register the notification service worker:', error);
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
