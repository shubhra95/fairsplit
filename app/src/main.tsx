import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './styles.css';
import Landing from './screens/Landing';
import NewBill from './screens/NewBill';
import BillPage from './screens/BillPage';

function NotFound() {
  return (
    <main className="page narrow center">
      <h1>Page not found</h1>
      <a className="btn primary" href="/new">Split a bill</a>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/new" element={<NewBill />} />
        <Route path="/b/:id" element={<BillPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
