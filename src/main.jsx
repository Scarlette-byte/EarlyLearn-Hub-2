import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import ErrorBoundary from './components/ui/ErrorBoundary.jsx';
import { installVitePreloadErrorGuard } from './lib/lazyWithRetry.js';
import { installDevRequestLoopGuard } from './lib/requestGuard.js';
import './index.css';

installVitePreloadErrorGuard();
installDevRequestLoopGuard();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
