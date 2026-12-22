import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import BroadcastApp from './BroadcastApp.jsx';
import './style.css';

registerSW({ immediate: true });

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BroadcastApp />
  </React.StrictMode>
);
