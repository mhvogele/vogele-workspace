/**
 * Kundenportal: alle Projekte eines Kundenkontos mit dem, was neu oder offen ist.
 * Ein Klick öffnet das Projekt (mit den Rechten dieses Zugangs).
 */
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import type { PortalClient, PortalProject } from '@vw/sdk/shared';
import { Button, Card, Check, Empty, ErrorNote, Field, Input, Spinner, fmtDate, useAction, useLoad } from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';

/** Startseite des Kundenportals: alle Projekte der Person mit „Neu seit dem letzten Besuch“. */
export function Portal() {
  const { client, ready, refresh, toast } = useSession();
  const nav = useNavigate();
  const data = useLoad(
    () => (client ? api.get<{ client: PortalClient; projects: PortalProject[] }>('/api/portal') : Promise.resolve(null)),
    [client?.id]
  );
  const [settings, setSettings] = useState(false);
  const open = useAction(async (p: PortalProject, target = '') => {
    await api.post(`/api/portal/enter/${p.guestId}`);
    await refresh();
    nav(`/p/${p.slug}${target}`);
  });
  const logout = async () => {
    await api.post('/api/logout');
    await refresh();
    nav('/login');
  };
  if (!ready) return <Spinner />;
  if (!client) return <Navigate to="/login" replace />;
  const projects = data.data?.projects ?? [];
  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">
          <img src="/vogele-v.svg" alt="" width={22} height={22} />
          <span>
            <b>VOGELE</b> Kundenportal
          </span>
        </span>
        <nav className="topnav">
          <button type="button" className="linkish" onClick={() => setSettings(!settings)}>
            {client.name || client.email}
          </button>
          <Button variant="ghost" onClick={logout}>
            Abmelden
          </Button>
        </nav>
      </header>
      <main className="main">
        <div className="stack portal">
          <div>
            <p className="label">Willkommen{client.name ? `, ${client.name}` : ''}</p>
            <h1>Ihre Projekte</h1>
          </div>
          {settings && (
            <PortalSettings
              client={client}
              onSaved={async () => {
                await refresh();
                toast('Gespeichert');
              }}
            />
          )}
          <ErrorNote error={data.error ?? open.error} />
          {data.loading ? (
            <Spinner />
          ) : !projects.length ? (
            <Empty title="Noch keine Projekte">Sobald VOGELE Ihnen ein Projekt freigibt, erscheint es hier.</Empty>
          ) : (
            <div className="portal-grid">
              {projects.map((p) => (
                <article key={p.guestId} className="portal-card" style={{ borderTopColor: p.color }}>
                  <div className="portal-head">
                    <div>
                      {p.client && <p className="label">{p.client}</p>}
                      <h2>{p.name}</h2>
                    </div>
                    {p.items.length > 0 && <span className="portal-new">{p.items.reduce((n, i) => n + i.count, 0)} neu</span>}
                  </div>
                  {p.items.length ? (
                    <ul className="portal-items">
                      {p.items.map((it, i) => (
                        <li key={i}>
                          <button type="button" className="portal-item" onClick={() => open.run(p, `/${it.moduleId}${it.path ?? ''}`)}>
                            <b>{it.count}</b> <span>{it.label}</span> <span className="muted small portal-mod">{it.moduleName}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted small">{p.lastVisit ? 'Nichts Neues seit Ihrem letzten Besuch.' : 'Noch nicht geöffnet.'}</p>
                  )}
                  <div className="row-between">
                    <span className="small muted">{p.lastVisit ? `Zuletzt da: ${fmtDate(p.lastVisit)}` : ''}</span>
                    <Button variant="primary" busy={open.busy} onClick={() => open.run(p)}>
                      Öffnen
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </main>
      <footer className="foot small muted">VOGELE Kundenportal</footer>
    </div>
  );
}

function PortalSettings({ client, onSaved }: { client: PortalClient; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(client.name);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const save = useAction(async (body: Record<string, unknown>) => {
    await api.patch('/api/portal/me', body);
    await onSaved();
  });
  const savePw = useAction(async () => {
    if (pw.next !== pw.again) throw new Error('Die neuen Passwörter stimmen nicht überein.');
    await api.post('/api/portal/password', { current: pw.current, next: pw.next });
    setPw({ current: '', next: '', again: '' });
    await onSaved();
  });
  return (
    <Card title="Mein Zugang">
      <div className="stack">
        <p className="muted small">{client.email}</p>
        <Field label="Name">
          <div className="copy">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
            <Button busy={save.busy} disabled={!name.trim() || name === client.name} onClick={() => save.run({ name })}>
              Speichern
            </Button>
          </div>
        </Field>
        <Check checked={client.emailUpdates} onChange={(v) => save.run({ emailUpdates: v })}>
          Per E-Mail informieren, wenn es Neues gibt (Entwürfe, Präsentationen, Fragebögen)
        </Check>
        <ErrorNote error={save.error} />
        <div className="grid">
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
          <Field label="Wiederholen">
            <Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} />
          </Field>
        </div>
        <ErrorNote error={savePw.error} />
        <div>
          <Button disabled={!pw.current || !pw.next} busy={savePw.busy} onClick={() => savePw.run()}>
            Passwort ändern
          </Button>
        </div>
      </div>
    </Card>
  );
}
