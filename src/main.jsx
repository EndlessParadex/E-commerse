import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { installCatalogStaffFetch } from './state/catalogStaff.js';

// Import Design System kita
import './styles/fonts.css';
import './styles/global.css';
import './styles/future.css';

// Marks Admin requests for catalog staff accounts; does nothing for everyone else.
installCatalogStaffFetch();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
