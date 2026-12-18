import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts.css';
import { App } from './App';
import { installGlobalErrorHandlers } from './errors';
import './styles.css';
import './theme/refined.css';

installGlobalErrorHandlers();

const root = document.getElementById('root');
if (!root) throw new Error('Elemento #root não encontrado');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
