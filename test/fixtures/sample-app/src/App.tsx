import { Routes, Route } from 'react-router-dom';
import { App as Home } from './index';

// Leads can also arrive from Zapier.
export function Shell() {
  return (
    <Routes>
      <Route path="/inbox" element={<Home />} />
      <Route path="settings" element={<Home />} />
    </Routes>
  );
}
