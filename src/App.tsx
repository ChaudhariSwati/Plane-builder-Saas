import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useApp } from './AppContext';
import QuoteEditor from './pages/QuoteEditor';
import Quotes from './pages/Quotes';
import PriceLists from './pages/PriceLists';
import Settings from './pages/Settings';

export default function App() {
  const { ready, index, profile } = useApp();
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="logo-dot">Q</span>
          <div>
            <strong>QuoteDesk</strong>
            <small>{profile.name || 'Electrical quotations'}</small>
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/new" className={({ isActive }) => (isActive ? 'active' : '')}>New Quote</NavLink>
          <NavLink to="/quotes">Quotations</NavLink>
          <NavLink to="/price-lists">Price Lists</NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>
        <span className="pill">{ready ? `${index.size.toLocaleString('en-IN')} items` : 'Loading…'}</span>
      </header>
      <main className="main">
        {!ready ? (
          <div className="card center muted">Loading price lists…</div>
        ) : (
          <Routes>
            <Route path="/" element={<Navigate to="/new" replace />} />
            <Route path="/new" element={<QuoteEditor key="new" />} />
            <Route path="/quotes/:id" element={<QuoteEditor />} />
            <Route path="/quotes" element={<Quotes />} />
            <Route path="/price-lists" element={<PriceLists />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/new" replace />} />
          </Routes>
        )}
      </main>
    </div>
  );
}
