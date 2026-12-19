import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App.tsx';
import { RuntimeErrorBoundary } from './components/RuntimeErrorBoundary.tsx';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RuntimeErrorBoundary>
      <App />
    </RuntimeErrorBoundary>
  </React.StrictMode>
);
