import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom'; // <-- Make sure this is imported
import App from './App.jsx';
import './index.css'; // Includes Tailwind directives

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter> {/* <-- Make sure App is wrapped */}
      <App />
    </BrowserRouter>
  </React.StrictMode>
);