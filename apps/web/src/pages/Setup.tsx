import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorNote, Field, Input, Spinner, useAction, useLoad } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';
import { AuthFrame } from './Login';

/** Einrichtungslink: Passwort für ein neues Konto setzen (oder zurücksetzen) */
export function Setup() {
  const { token = '' } = useParams();
  const { refresh } = useSession();
  const nav = useNavigate();
  const info = useLoad(() => api.get<{ email: string; name: string }>(`/api/setup/${token}`), [token]);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const save = useAction(async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) throw new Error('Die Passwörter stimmen nicht überein.');
    await api.post(`/api/setup/${token}`, { password: pw, ...(name.trim() ? { name } : {}) });
    await refresh();
    nav('/');
  });
  return (
    <AuthFrame>
      {info.loading ? <Spinner /> : info.error ? <ErrorNote error={info.error} /> : (
        <>
          <h1>Konto einrichten</h1>
          <p className="muted">{info.data!.email}</p>
          <form className="stack" onSubmit={save.run}>
            <Field label="Name"><Input value={name} placeholder={info.data!.name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Neues Passwort" hint="Mindestens 10 Zeichen."><Input type="password" autoComplete="new-password" required minLength={10} value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Passwort wiederholen"><Input type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
            <ErrorNote error={save.error} />
            <Button variant="primary" busy={save.busy} type="submit">Speichern und anmelden</Button>
          </form>
        </>
      )}
    </AuthFrame>
  );
}
