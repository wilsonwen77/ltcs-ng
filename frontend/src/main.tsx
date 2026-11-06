import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AppProvider } from './state/AppState';
import { installOfflineWriteGuard } from './pwa/offlineWriteGuard';
import { registerServiceWorker } from './pwa/registerSW';
import './i18n';
import './styles.css';
import './styles.mobile-nav.css';
import './styles.home.css';
import './styles.list.css';

// T1：離線寫入守衛須在任何 API 呼叫前安裝。
installOfflineWriteGuard();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);

// T1：PWA service worker（僅 PROD 註冊；非阻斷）。
registerServiceWorker();
