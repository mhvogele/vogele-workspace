import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorNote, Field, Input, useAction } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-box">
        <div className="auth-brand"><img src="/vogele-v.svg" alt="" width={28} height={28} /><span><b>VOGELE</b> Workspace</span></div>
        {children}
      </div>
    </div>
  );
}

export function Login() {
  const { principal, refresh } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useAction(async (e: FormEvent) => {
    e.preventDefault();
    await api.post('/api/login', { email, password });
    await refresh();
  });
  const next = params.get('weiter');
  if (principal) return <Navigate to={next && next.startsWith('/') && !next.startsWith('//') ? next : '/'} replace />;
  return (
    <AuthFrame>
      <h1>Anmelden</h1>
      <p className="muted">Für VOGELE-Mitarbeiter. Kunden öffnen ihren persönlichen Link.</p>
      <form className="stack" onSubmit={login.run}>
        <Field label="E-Mail"><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Passwort"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <ErrorNote error={login.error} />
        <Button variant="primary" busy={login.busy} type="submit">Anmelden</Button>
      </form>
      <p className="small muted">Passwort vergessen? Ein Admin schickt Ihnen einen neuen Einrichtungslink.</p>
    </AuthFrame>
  );
}
