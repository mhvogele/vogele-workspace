import { useState } from 'react';
import type { PublicUser } from '@vw/sdk/shared';
import { Badge, Button, Card, Check, CopyField, ErrorNote, Field, Input, Modal, Select, Spinner, fmtDate, useAction, useLoad } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';

/** Verwaltung: Konten, Claude, Workspace-Protokoll (nur Admins) */
export function Admin() {
  return (
    <div className="stack">
      <div><p className="label">Workspace</p><h1>Verwaltung</h1></div>
      <Users />
      <Settings />
      <AuditLog />
    </div>
  );
}

function Users() {
  const users = useLoad(() => api.get<PublicUser[]>('/api/admin/users'));
  const { principal } = useSession();
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: string; email: string } | null>(null);
  const act = useAction(async (fn: () => Promise<unknown>) => { await fn(); await users.reload(); });
  return (
    <Card title="VOGELE-Konten" actions={<Button variant="primary" onClick={() => setAdding(true)}>Konto anlegen</Button>}>
      <p className="muted small">Neue Mitarbeiter bekommen einen Einrichtungslink (7 Tage gültig) und setzen ihr Passwort selbst. Es gibt keine Selbstregistrierung.</p>
      {users.loading ? <Spinner /> : (
        <table className="table">
          <thead><tr><th>Name</th><th>Rolle</th><th>Zuletzt angemeldet</th><th /></tr></thead>
          <tbody>
            {(users.data ?? []).map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b><div className="small muted">{u.email}</div></td>
                <td><Select style={{ width: 150 }} value={u.role} disabled={u.id === principal?.id} onChange={(e) => act.run(() => api.patch(`/api/admin/users/${u.id}`, { role: e.target.value }))}>
                  <option value="member">Mitarbeiter</option><option value="admin">Admin</option>
                </Select></td>
                <td className="small">{u.active ? fmtDate(u.lastLoginAt) : <Badge tone="off">deaktiviert</Badge>}</td>
                <td><div className="row" style={{ justifyContent: 'flex-end' }}>
                  <Button variant="ghost" onClick={() => act.run(async () => setLink({ ...(await api.post<{ url: string; expiresAt: string }>(`/api/admin/users/${u.id}/setup-link`)), email: u.email }))}>Einrichtungslink</Button>
                  {u.id !== principal?.id && <Button variant="ghost" onClick={() => act.run(() => api.patch(`/api/admin/users/${u.id}`, { active: !u.active }))}>{u.active ? 'Deaktivieren' : 'Aktivieren'}</Button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorNote error={act.error} />
      {adding && <AddUser onClose={() => setAdding(false)} onDone={(l) => { setAdding(false); setLink(l); void users.reload(); }} />}
      {link && (
        <Modal title="Einrichtungslink" onClose={() => setLink(null)}>
          <p>Diesen Link an <b>{link.email}</b> schicken. Gültig bis {fmtDate(link.expiresAt)}.</p>
          <CopyField value={link.url} />
        </Modal>
      )}
    </Card>
  );
}

function AddUser({ onClose, onDone }: { onClose: () => void; onDone: (l: { url: string; expiresAt: string; email: string }) => void }) {
  const [f, setF] = useState({ name: '', email: '', role: 'member' });
  const save = useAction(async () => {
    const r = await api.post<{ setupLink: { url: string; expiresAt: string } }>('/api/admin/users', f);
    onDone({ ...r.setupLink, email: f.email });
  });
  return (
    <Modal title="Konto anlegen" onClose={onClose}>
      <Field label="Name"><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="E-Mail"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Rolle" hint="Admins sehen alle Projekte und die Verwaltung."><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="member">Mitarbeiter</option><option value="admin">Admin</option></Select></Field>
      <ErrorNote error={save.error} />
      <div className="row"><Button variant="primary" busy={save.busy} onClick={() => save.run()}>Anlegen</Button><Button variant="ghost" onClick={onClose}>Abbrechen</Button></div>
    </Modal>
  );
}

interface AdminSettings { aiEnabled: boolean; aiModel: string; aiKeySet: boolean; aiKeySource: string; aiKeyHint: string; defaultModel: string; version: string; modules: { id: string; name: string; version: string }[] }

function Settings() {
  const s = useLoad(() => api.get<AdminSettings>('/api/admin/settings'));
  const { refresh, toast } = useSession();
  const [key, setKey] = useState('');
  const [model, setModel] = useState<string | null>(null);
  const save = useAction(async (body: Record<string, unknown>) => {
    s.setData(await api.put<AdminSettings>('/api/admin/settings', body).then(() => api.get<AdminSettings>('/api/admin/settings')));
    setKey(''); await refresh(); toast('Gespeichert');
  });
  if (!s.data) return <Card title="Claude">{s.loading ? <Spinner /> : <ErrorNote error={s.error} />}</Card>;
  const d = s.data;
  return (
    <Card title="Claude">
      <div className="stack">
        <p className="muted small">Ein API-Schlüssel für den ganzen Workspace (Abrechnung nach Verbrauch über die Anthropic Console). Mitarbeiter und Kunden brauchen kein eigenes Claude-Konto. Zusätzlich muss Claude in jedem Projekt eingeschaltet werden.</p>
        <Check checked={d.aiEnabled} onChange={(v) => save.run({ aiEnabled: v })}>Claude im Workspace einschalten</Check>
        <Field label="API-Schlüssel" hint={d.aiKeySet ? `Hinterlegt (${d.aiKeySource === 'env' ? 'aus Server-Umgebung' : 'verschlüsselt gespeichert'}) ${d.aiKeyHint}` : 'Noch kein Schlüssel hinterlegt.'}>
          <div className="copy"><Input type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} /><Button disabled={!key} busy={save.busy} onClick={() => save.run({ aiKey: key })}>Speichern</Button></div>
        </Field>
        {d.aiKeySource === 'settings' && <div><Button variant="ghost" onClick={() => save.run({ aiKey: '' })}>Gespeicherten Schlüssel entfernen</Button></div>}
        <Field label="Modell" hint={`Standard: ${d.defaultModel}`}>
          <div className="copy"><Input value={model ?? d.aiModel} onChange={(e) => setModel(e.target.value)} /><Button disabled={model === null} onClick={() => save.run({ aiModel: model })}>Übernehmen</Button></div>
        </Field>
        <ErrorNote error={save.error} />
        <p className="small muted">Version {d.version} · Module: {d.modules.map((m) => `${m.name} ${m.version}`).join(', ')}</p>
      </div>
    </Card>
  );
}

function AuditLog() {
  const [open, setOpen] = useState(false);
  const log = useLoad(() => (open ? api.get<any[]>('/api/admin/audit') : Promise.resolve([])), [open]);
  return (
    <Card title="Workspace-Protokoll" actions={<Button variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Ausblenden' : 'Anzeigen'}</Button>}>
      {open && (log.loading ? <Spinner /> : (
        <table className="table"><tbody>
          {(log.data ?? []).map((a) => <tr key={a.id}><td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(a.at)}</td><td className="small">{a.actorName || '–'}</td><td className="small"><code>{a.action}</code></td><td className="small muted">{a.ip}</td></tr>)}
        </tbody></table>
      ))}
    </Card>
  );
}
