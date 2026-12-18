import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from '@vw/ui';
import { SessionProvider, useSession } from './session';
import { Layout } from './Layout';
import { Login } from './pages/Login';
import { Setup } from './pages/Setup';
import { GuestEnter } from './pages/GuestEnter';
import { Dashboard } from './pages/Dashboard';
import { ProjectPage } from './pages/ProjectPage';
import { Admin } from './pages/Admin';
import { Account } from './pages/Account';
import { PublicPage } from './pages/PublicPage';
import { Portal } from './pages/Portal';

/** Wurzel der Oberfläche: Sitzung, Dialoge und Routen. */
export function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/einrichten/:token" element={<Setup />} />
        <Route path="/kunde/einrichten/:token" element={<Setup portal />} />
        <Route path="/portal" element={<Portal />} />
        <Route path="/g/:token" element={<GuestEnter />} />
        <Route path="/o/:moduleId/*" element={<PublicPage />} />
        <Route path="*" element={<Private />} />
      </Routes>
    </SessionProvider>
  );
}

/** Alles hinter der Anmeldung */
function Private() {
  const { principal, client, ready } = useSession();
  const loc = useLocation();
  if (!ready) return <Spinner />;
  if (!principal && client) return <Navigate to="/portal" replace />;
  if (!principal) return <Navigate to={`/login?weiter=${encodeURIComponent(loc.pathname)}`} replace />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={principal.kind === 'guest' ? <GuestHome /> : <Dashboard />} />
        <Route path="/p/:slug/*" element={<ProjectPage />} />
        <Route path="/admin/*" element={principal.kind === 'user' && principal.role === 'admin' ? <Admin /> : <Navigate to="/" />} />
        <Route path="/konto" element={principal.kind === 'user' ? <Account /> : <Navigate to="/" />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Layout>
  );
}

/** Kunden landen direkt in ihrem Projekt */
function GuestHome() {
  const { principal } = useSession();
  if (principal?.kind !== 'guest') return null;
  return <Navigate to={`/p/${principal.projectId}`} replace />;
}
