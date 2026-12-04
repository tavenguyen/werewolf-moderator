import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { installGlobalDiagnosticsCapture } from './feedback/diagnosticsBuffer';
import './styles.css';

installGlobalDiagnosticsCapture();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
