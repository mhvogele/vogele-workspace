import type { ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Button } from '@vw/ui';
import { api } from './api';
import { useSession } from './session';
import { Bell } from './Bell';

/** Rahmen mit Kopfzeile und Navigation für angemeldete Personen. */
export function Layout({ children }: { children: ReactNode }) {
  const { principal, client, refresh, version } = useSession();
  const nav = useNavigate();
  const logout = async () => {
    await api.post('/api/logout');
    await refresh();
    nav('/login');
  };
  const staff = principal?.kind === 'user';
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand" aria-label="Startseite">
          <img src="/vogele-v.svg" alt="" width={22} height={22} />
          <span>
            <b>VOGELE</b> Workspace
          </span>
        </Link>
        <nav className="topnav">
          {staff && (
            <NavLink to="/" end>
              Projekte
            </NavLink>
          )}
          {staff && principal.role === 'admin' && <NavLink to="/admin">Verwaltung</NavLink>}
          {staff && <Bell />}
          {staff && <NavLink to="/konto">{principal.name || principal.email}</NavLink>}
          {!staff && client && <NavLink to="/portal">Alle Projekte</NavLink>}
          {!staff && principal && <span className="muted small">{principal.name || 'Kundenzugang'}</span>}
          <Button variant="ghost" onClick={logout}>
            Abmelden
          </Button>
        </nav>
      </header>
      <main className="main">{children}</main>
      <footer className="foot small muted">VOGELE Workspace {version && `· ${version}`}</footer>
    </div>
  );
}
