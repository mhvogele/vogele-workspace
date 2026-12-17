import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorNote, Field, Input, Spinner, useAction, useLoad } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';
import { AuthFrame } from './Login';

/** Kundenlink: optional Passwort, beim ersten Mal den Namen erfragen */
export function GuestEnter() {
  const { token = '' } = useParams();
  const { refresh } = useSession();
  const nav = useNavigate();
  const info = useLoad(() => api.get<{ label: string; name: string; needsPassword: boolean; project: { name: string; client: string } }>(`/api/guest/${token}`), [token]);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const enter = useAction(async (e: FormEvent) => {
    e.preventDefault();
    const r = await api.post<{ slug: string }>(`/api/guest/${token}`, { ...(password ? { password } : {}), ...(name.trim() ? { name: name.trim() } : {}) });
    await refresh();
    nav(`/p/${r.slug}`, { replace: true });
  });
  return (
    <AuthFrame>
      {info.loading ? <Spinner /> : info.error ? <ErrorNote error={info.error} /> : (
        <>
          <p className="label">{info.data!.project.client || 'Projekt'}</p>
          <h1>{info.data!.project.name}</h1>
          <p className="muted">Willkommen im Projektraum von VOGELE.</p>
          <form className="stack" onSubmit={enter.run}>
            {!info.data!.name && (
              <Field label="Ihr Name" hint="Erscheint bei Kommentaren und Freigaben.">
                <Input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            )}
            {info.data!.needsPassword && (
              <Field label="Passwort"><Input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            )}
            <ErrorNote error={enter.error} />
            <Button variant="primary" busy={enter.busy} type="submit">Projekt öffnen</Button>
          </form>
          <p className="small muted">Mit dem Öffnen wird ein technisch notwendiges Sitzungs-Cookie gesetzt. Keine Werbung, kein Tracking.</p>
        </>
      )}
    </AuthFrame>
  );
}
