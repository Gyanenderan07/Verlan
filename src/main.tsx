import React from 'react';
import ReactDOM from 'react-dom/client';
import { GlisseProvider } from './components/glass';
import App from './App';
import './styles/verlan.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <GlisseProvider>
      <App />
    </GlisseProvider>
  </React.StrictMode>
);
