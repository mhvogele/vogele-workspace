import { useEffect, useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, Spinner, useAction, useLoad } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';

/** Seite „Mein Konto“: Name, Passwort, Benachrichtigungen. */
export function Account() {
  const { principal, refresh, toast } = useSession();
  const [name, setName] = useState(principal?.name ?? '');
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const saveName = useAction(async () => {
    await api.patch('/api/me', { name });
    await refresh();
    toast('Gespeichert');
  });
  const savePw = useAction(async () => {
    if (pw.next !== pw.again) throw new Error('Die neuen Passwörter stimmen nicht überein.');
    await api.post('/api/me/password', { current: pw.current, next: pw.next });
    setPw({ current: '', next: '', again: '' });
    toast('Passwort geändert');
  });
  if (principal?.kind !== 'user') return null;
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <div>
        <p className="label">{principal.email}</p>
        <h1>Mein Konto</h1>
      </div>
      <Card title="Name">
        <div className="copy">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
          <Button busy={saveName.busy} onClick={() => saveName.run()}>
            Speichern
          </Button>
        </div>
        <ErrorNote error={saveName.error} />
      </Card>
      <Card title="Passwort ändern">
        <div className="stack">
          <Field label="Aktuelles Passwort">
            <Input
              type="password"
              autoComplete="current-password"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
            />
          </Field>
          <Field label="Neues Passwort" hint="Mindestens 10 Zeichen.">
            <Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <Field label="Neues Passwort wiederholen">
            <Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} />
          </Field>
          <ErrorNote error={savePw.error} />
          <div>
            <Button variant="primary" busy={savePw.busy} onClick={() => savePw.run()}>
              Passwort ändern
            </Button>
          </div>
        </div>
      </Card>
      <NotificationPrefs />
    </div>
  );
}

interface Pref {
  type: string;
  label: string;
  module: string;
  inApp: boolean;
  email: boolean;
}
interface PrefData {
  mailEnabled: boolean;
  email: string;
  types: Pref[];
}

/** Was bekomme ich im Workspace (Glocke) und was per E-Mail? */
function NotificationPrefs() {
  const { toast } = useSession();
  const d = useLoad(() => api.get<PrefData>('/api/me/notification-settings'));
  const [rows, setRows] = useState<Pref[] | null>(null);
  useEffect(() => {
    if (d.data) setRows(d.data.types);
  }, [d.data]);
  const loaded = rows !== null;
  useEffect(() => {
    if (loaded && location.hash === '#benachrichtigungen') document.getElementById('benachrichtigungen')?.scrollIntoView();
  }, [loaded]);
  const save = useAction(async (next: Pref[]) => {
    setRows(next);
    await api.put('/api/me/notification-settings', { prefs: next.map((p) => ({ type: p.type, inApp: p.inApp, email: p.email })) });
    toast('Gespeichert');
  });
  const set = (i: number, k: 'inApp' | 'email', v: boolean) => rows && save.run(rows.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  return (
    <div id="benachrichtigungen">
      <Card title="Benachrichtigungen">
        {!rows || !d.data ? (
          d.loading ? (
            <Spinner />
          ) : (
            <ErrorNote error={d.error} />
          )
        ) : (
          <div className="stack">
            <p className="muted small">
              Du bekommst nur Benachrichtigungen aus Projekten, in denen du Mitglied bist, und nichts zu dem, was du selbst tust.
              {d.data.mailEnabled
                ? ` E-Mails gehen an ${d.data.email}.`
                : ' Der E-Mail-Versand ist im Workspace noch nicht eingerichtet; bis dahin gibt es nur die Glocke.'}
            </p>
            <table className="table prefs-table">
              <thead>
                <tr>
                  <th>Ereignis</th>
                  <th style={{ width: 110, textAlign: 'center' }}>Im Workspace</th>
                  <th style={{ width: 90, textAlign: 'center' }}>E-Mail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p, i) => (
                  <tr key={p.type}>
                    <td>
                      {p.label}
                      <div className="small muted">{p.module}</div>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        aria-label={`${p.label}: im Workspace`}
                        checked={p.inApp}
                        onChange={(e) => set(i, 'inApp', e.target.checked)}
                      />
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        aria-label={`${p.label}: per E-Mail`}
                        checked={p.email}
                        disabled={!d.data!.mailEnabled && !p.email}
                        onChange={(e) => set(i, 'email', e.target.checked)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ErrorNote error={save.error} />
          </div>
        )}
      </Card>
    </div>
  );
}
