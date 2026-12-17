import { useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, useAction } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';

export function Account() {
  const { principal, refresh, toast } = useSession();
  const [name, setName] = useState(principal?.name ?? '');
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const saveName = useAction(async () => { await api.patch('/api/me', { name }); await refresh(); toast('Gespeichert'); });
  const savePw = useAction(async () => {
    if (pw.next !== pw.again) throw new Error('Die neuen Passwörter stimmen nicht überein.');
    await api.post('/api/me/password', { current: pw.current, next: pw.next });
    setPw({ current: '', next: '', again: '' }); toast('Passwort geändert');
  });
  if (principal?.kind !== 'user') return null;
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <div><p className="label">{principal.email}</p><h1>Mein Konto</h1></div>
      <Card title="Name">
        <div className="copy"><Input value={name} onChange={(e) => setName(e.target.value)} /><Button busy={saveName.busy} onClick={() => saveName.run()}>Speichern</Button></div>
        <ErrorNote error={saveName.error} />
      </Card>
      <Card title="Passwort ändern">
        <div className="stack">
          <Field label="Aktuelles Passwort"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="Neues Passwort" hint="Mindestens 10 Zeichen."><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          <Field label="Neues Passwort wiederholen"><Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} /></Field>
          <ErrorNote error={savePw.error} />
          <div><Button variant="primary" busy={savePw.busy} onClick={() => savePw.run()}>Passwort ändern</Button></div>
        </div>
      </Card>
    </div>
  );
}
