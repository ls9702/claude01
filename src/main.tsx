import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/common/ErrorBoundary';
import './index.css';
import { captureInviteCode } from './sync/access';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root element not found');

// 라우터가 해시를 고쳐 쓰기 전에 (M56).
captureInviteCode();

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
