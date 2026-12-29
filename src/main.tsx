import { createRoot } from 'react-dom/client';
import './lib/i18nConfig';
import App from './App.tsx';
import './index.css';
import { registerRedoraServiceWorker } from './lib/notificationEngine';

createRoot(document.getElementById('root')!).render(<App />);

// Register Service Worker safely after mount for notification click routing & offline shell
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    void registerRedoraServiceWorker();
  });
}
