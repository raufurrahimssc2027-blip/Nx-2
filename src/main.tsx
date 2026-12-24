import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App.tsx';
import './index.css';
import { initializeAppSecurityShield } from './lib/appSecurity';
import { initGlobalScrollCardMotion } from './lib/scrollCardMotion';

if (typeof document !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
  document.documentElement.classList.add('nexora-native-android');
}

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    console.warn('[App] Handled async rejection:', event.reason);
  });
}

// Activate Enterprise Application Shield
initializeAppSecurityShield();
// Activate global 120fps scroll card fade/rise/drop engine across all views
initGlobalScrollCardMotion();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
