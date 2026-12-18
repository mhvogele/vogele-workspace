import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorNote, Field, Input, useAction } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';

/** Gemeinsamer Rahmen für Anmelde- und Einrichtungsseiten. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-box">
        <div className="auth-brand">
          <img src="/vogele-v.svg" alt="" width={28} height={28} />
          <span>
            <b>VOGELE</b> Workspace
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Anmeldung für VOGELE-Konten und Kundenportal, mit „Passwort vergessen“. */
export function Login() {
  const { principal, client, refresh } = useSession();
  const nav = useNavigate();
  const [forgot, setForgot] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useAction(async (e: FormEvent) => {
    e.preventDefault();
    const r = await api.post<{ portal?: boolean }>('/api/login', { email, password });
    await refresh();
    if (r.portal) nav('/portal');
  });
  const sendForgot = useAction(async () => {
    const r = await api.post<{ mailEnabled: boolean }>('/api/portal/forgot', { email });
    if (!r.mailEnabled)
      throw new Error('E-Mails sind gerade nicht eingerichtet. Bitte wenden Sie sich an Ihren Ansprechpartner bei VOGELE.');
    setForgotSent(true);
  });
  const next = params.get('weiter');
  if (!principal && client) return <Navigate to="/portal" replace />;
  if (principal) return <Navigate to={next && next.startsWith('/') && !next.startsWith('//') ? next : '/'} replace />;
  return (
    <AuthFrame>
      <h1>Anmelden</h1>
      <p className="muted">
        Für VOGELE-Mitarbeiter und Kunden mit Zugang zum Kundenportal. Ohne Portal-Zugang öffnen Kunden ihren persönlichen Link.
      </p>
      <form className="stack" onSubmit={login.run}>
        <Field label="E-Mail">
          <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Passwort">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorNote error={login.error} />
        <Button variant="primary" busy={login.busy} type="submit">
          Anmelden
        </Button>
      </form>
      {!forgot ? (
        <p className="small muted">
          Passwort vergessen?{' '}
          <button type="button" className="linkish" onClick={() => setForgot(true)}>
            Kunden: neuen Link anfordern
          </button>
          . VOGELE-Mitarbeiter bekommen einen neuen Einrichtungslink vom Admin.
        </p>
      ) : forgotSent ? (
        <p className="small">Wenn es zu dieser E-Mail ein Kundenkonto gibt, ist ein Link zum Festlegen eines neuen Passworts unterwegs.</p>
      ) : (
        <div className="stack">
          <p className="small muted">E-Mail oben eintragen, dann:</p>
          <ErrorNote error={sendForgot.error} />
          <div>
            <Button disabled={!email} busy={sendForgot.busy} onClick={() => sendForgot.run()}>
              Link zum neuen Passwort senden
            </Button>
          </div>
        </div>
      )}
    </AuthFrame>
  );
}
