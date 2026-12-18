import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Level, ModuleInfo, PublicGuest } from '@vw/sdk/shared';
import {
  RichText,
  Badge,
  Button,
  Card,
  Check,
  CopyField,
  Empty,
  ErrorNote,
  Field,
  Input,
  Modal,
  PALETTE,
  Select,
  Spinner,
  cx,
  fmtDate,
  fmtSize,
  useAction,
  useLoad
} from '@vw/ui';
import { api } from '../api';
import { useSession } from '../session';
import type { ProjectData } from './ProjectPage';

const LEVEL_LABEL: Record<Level, string> = {
  none: 'kein Zugriff',
  view: 'ansehen',
  comment: 'kommentieren / freigeben',
  edit: 'bearbeiten',
  manage: 'verwalten'
};

/** Projekteinstellungen: Stammdaten, Module, Mitglieder, Kundenzugänge, Claude. */
export function ProjectSettings({ data, onChange }: { data: ProjectData; onChange: () => void }) {
  return (
    <div className="stack">
      <General data={data} onChange={onChange} />
      <Guests projectId={data.project.id} />
      <Members projectId={data.project.id} />
      <Audit projectId={data.project.id} />
      <Danger data={data} onChange={onChange} />
    </div>
  );
}

function General({ data, onChange }: { data: ProjectData; onChange: () => void }) {
  const p = data.project;
  const { toast } = useSession();
  const modules = useLoad(() => api.get<ModuleInfo[]>('/api/modules'));
  const [f, setF] = useState({ name: p.name, client: p.client, description: p.description, color: p.color, aiEnabled: p.aiEnabled });
  const [mods, setMods] = useState<string[] | null>(null);
  const active = mods ?? p.modules; // VOGELE sieht alle aktiven Module
  const save = useAction(async () => {
    await api.patch(`/api/projects/${p.id}`, { ...f, modules: active });
    toast('Gespeichert');
    onChange();
  });
  return (
    <Card title="Projekt">
      <div className="stack">
        <div className="grid">
          <Field label="Name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Kunde">
            <Input value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} />
          </Field>
        </div>
        <Field label="Beschreibung">
          <RichText
            tools={['B', 'I', '• Liste']}
            value={f.description}
            onChange={(description) => setF((x) => ({ ...x, description }))}
            label="Beschreibung"
            minHeight={70}
          />
        </Field>
        <Field label="Farbe">
          <div className="swatches">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                className={cx('swatch', c === f.color && 'is-active')}
                style={{ background: c }}
                onClick={() => setF({ ...f, color: c })}
              />
            ))}
          </div>
        </Field>
        <div className="field">
          <span className="field-label">Module</span>
          {(modules.data ?? []).map((m) => (
            <Check
              key={m.id}
              checked={active.includes(m.id)}
              onChange={(v) => setMods(v ? [...active, m.id] : active.filter((x) => x !== m.id))}
            >
              <b>{m.name}</b> <span className="muted small">– {m.description}</span>
            </Check>
          ))}
          <span className="field-hint">Ausgeschaltete Module behalten ihre Daten.</span>
        </div>
        <div className="field">
          <span className="field-label">Claude</span>
          {data.aiAvailable ? (
            <Check checked={f.aiEnabled} onChange={(v) => setF({ ...f, aiEnabled: v })}>
              Claude in diesem Projekt verwenden (Texte, Entwürfe, Assistent)
            </Check>
          ) : (
            <span className="muted small">Claude ist im Workspace ausgeschaltet. Ein Admin kann es unter Verwaltung einschalten.</span>
          )}
        </div>
        <ErrorNote error={save.error} />
        <div>
          <Button variant="primary" busy={save.busy} onClick={() => save.run()}>
            Speichern
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Guests({ projectId }: { projectId: string }) {
  const guests = useLoad(() => api.get<PublicGuest[]>(`/api/projects/${projectId}/guests`), [projectId]);
  const modules = useLoad(() => api.get<ModuleInfo[]>('/api/modules'));
  const [edit, setEdit] = useState<PublicGuest | 'new' | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [invite, setInvite] = useState<PublicGuest | null>(null);
  const act = useAction(async (fn: () => Promise<unknown>) => {
    await fn();
    await guests.reload();
  });
  return (
    <Card
      title="Kundenzugänge"
      actions={
        <Button variant="primary" onClick={() => setEdit('new')}>
          Neuer Zugang
        </Button>
      }
    >
      <p className="muted small">
        Kunden bekommen einen persönlichen Link, optional mit Passwort und Ablaufdatum. Rechte gelten je Modul. Mit „Ins Kundenportal“
        meldet sich der Kunde mit E-Mail und Passwort an und sieht alle seine Projekte an einem Ort.
      </p>
      {guests.loading ? (
        <Spinner />
      ) : !guests.data?.length ? (
        <Empty title="Noch keine Zugänge" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Zugang</th>
              <th>Rechte</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {guests.data.map((g) => (
              <tr key={g.id}>
                <td>
                  <b>{g.label}</b>
                  <div className="small muted">
                    {g.name || 'Name wird beim ersten Öffnen erfragt'}
                    {g.email && ` · ${g.email}`}
                  </div>
                </td>
                <td className="small">
                  {Object.entries(g.permissions)
                    .filter(([, l]) => l !== 'none')
                    .map(([m, l]) => `${modules.data?.find((x) => x.id === m)?.name ?? m}: ${LEVEL_LABEL[l]}`)
                    .join(', ') || '–'}
                </td>
                <td className="small">
                  {g.revokedAt ? (
                    <Badge tone="off">gesperrt</Badge>
                  ) : g.expiresAt && g.expiresAt < new Date().toISOString() ? (
                    <Badge tone="warn">abgelaufen</Badge>
                  ) : (
                    <Badge tone="ok">aktiv</Badge>
                  )}
                  {g.hasPassword && (
                    <>
                      {' '}
                      <Badge>Passwort</Badge>
                    </>
                  )}
                  {g.portal && (
                    <>
                      {' '}
                      <Badge tone="info">{g.portal.hasPassword ? 'Portal' : 'Portal: Einladung offen'}</Badge>
                    </>
                  )}
                  <div className="muted">zuletzt: {fmtDate(g.lastUsedAt)}</div>
                </td>
                <td>
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <Button variant="ghost" onClick={() => setEdit(g)}>
                      Bearbeiten
                    </Button>
                    {!g.portal || !g.portal.hasPassword ? (
                      <Button variant="ghost" onClick={() => setInvite(g)}>
                        {g.portal ? 'Einladung erneut' : 'Ins Kundenportal'}
                      </Button>
                    ) : (
                      <Button variant="ghost" onClick={() => act.run(() => api.del(`/api/projects/${projectId}/guests/${g.id}/portal`))}>
                        Aus dem Portal
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      onClick={() =>
                        act.run(async () =>
                          setLink((await api.post<{ link: string }>(`/api/projects/${projectId}/guests/${g.id}/link`)).link)
                        )
                      }
                    >
                      Neuer Link
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => act.run(() => api.patch(`/api/projects/${projectId}/guests/${g.id}`, { revoked: !g.revokedAt }))}
                    >
                      {g.revokedAt ? 'Entsperren' : 'Sperren'}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorNote error={act.error} />
      {edit && (
        <GuestForm
          projectId={projectId}
          guest={edit === 'new' ? null : edit}
          modules={modules.data ?? []}
          onClose={() => setEdit(null)}
          onSaved={(l) => {
            setEdit(null);
            if (l) setLink(l);
            void guests.reload();
          }}
        />
      )}
      {invite && <PortalInvite projectId={projectId} guest={invite} onClose={() => setInvite(null)} onDone={() => void guests.reload()} />}
      {link && (
        <Modal title="Link für den Kunden" onClose={() => setLink(null)}>
          <p>Diesen Link an den Kunden schicken. Er wird nur jetzt angezeigt; später lässt sich ein neuer erzeugen.</p>
          <CopyField value={link} />
        </Modal>
      )}
    </Card>
  );
}

function PortalInvite({
  projectId,
  guest,
  onClose,
  onDone
}: {
  projectId: string;
  guest: PublicGuest;
  onClose: () => void;
  onDone: () => void;
}) {
  const mail = useLoad(() => api.get<{ mailEnabled: boolean }>('/api/me/notification-settings'));
  const [email, setEmail] = useState(guest.portal?.email ?? guest.email);
  const [send, setSend] = useState(true);
  const [result, setResult] = useState<{ setupLink: { url: string; expiresAt: string } | null; mailed: boolean } | null>(null);
  const go = useAction(async () => {
    const mailOn = !!mail.data?.mailEnabled && send;
    setResult(await api.post(`/api/projects/${projectId}/guests/${guest.id}/portal`, { email, send: mailOn }));
    onDone();
  });
  return (
    <Modal title="Ins Kundenportal" onClose={onClose}>
      {!result ? (
        <div className="stack">
          <p className="muted small">
            Der Kunde meldet sich mit dieser E-Mail und einem eigenen Passwort an und sieht alle Projekte, für die er einen Zugang hat. Gibt
            es schon ein Kundenkonto mit dieser E-Mail, kommt dieses Projekt dazu.
          </p>
          <Field label="E-Mail des Kunden">
            <Input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {mail.data?.mailEnabled ? (
            <Check checked={send} onChange={setSend}>
              Einladung direkt per E-Mail senden
            </Check>
          ) : (
            <p className="small muted">Der E-Mail-Versand ist nicht eingerichtet. Du bekommst den Einladungslink zum Weiterleiten.</p>
          )}
          <ErrorNote error={go.error} />
          <div className="row">
            <Button variant="primary" disabled={!email} busy={go.busy} onClick={() => go.run()}>
              Aufnehmen
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Abbrechen
            </Button>
          </div>
        </div>
      ) : (
        <div className="stack">
          {!result.setupLink ? (
            <p>Der Kunde hat schon ein Passwort. Das Projekt erscheint ab sofort in seinem Portal.</p>
          ) : result.mailed ? (
            <p>
              Einladung an <b>{email}</b> gesendet. Der Link gilt bis {fmtDate(result.setupLink.expiresAt, false)}.
            </p>
          ) : (
            <>
              <p>
                Diesen Einladungslink an <b>{email}</b> schicken (gültig bis {fmtDate(result.setupLink.expiresAt, false)}):
              </p>
              <CopyField value={result.setupLink.url} />
            </>
          )}
          <div>
            <Button onClick={onClose}>Fertig</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function GuestForm({
  projectId,
  guest,
  modules,
  onClose,
  onSaved
}: {
  projectId: string;
  guest: PublicGuest | null;
  modules: ModuleInfo[];
  onClose: () => void;
  onSaved: (link?: string) => void;
}) {
  const [f, setF] = useState({
    label: guest?.label ?? '',
    name: guest?.name ?? '',
    email: guest?.email ?? '',
    password: '',
    expiresAt: guest?.expiresAt?.slice(0, 10) ?? ''
  });
  const [perms, setPerms] = useState<Record<string, Level>>(guest?.permissions ?? {});
  const [removePw, setRemovePw] = useState(false);
  const save = useAction(async () => {
    const body = {
      label: f.label,
      name: f.name,
      email: f.email,
      permissions: perms,
      expiresAt: f.expiresAt ? new Date(`${f.expiresAt}T23:59:59`).toISOString() : null,
      ...(f.password ? { password: f.password } : {}),
      ...(removePw ? { removePassword: true } : {})
    };
    if (guest) {
      await api.patch(`/api/projects/${projectId}/guests/${guest.id}`, body);
      onSaved();
    } else onSaved((await api.post<{ link: string }>(`/api/projects/${projectId}/guests`, body)).link);
  });
  return (
    <Modal title={guest ? 'Zugang bearbeiten' : 'Neuer Kundenzugang'} onClose={onClose}>
      <Field label="Bezeichnung" hint="Nur intern sichtbar, z. B. „GTG Marketing“.">
        <Input autoFocus value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
      </Field>
      <div className="grid">
        <Field label="Name (optional)">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="E-Mail (optional)">
          <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
      </div>
      <div className="field">
        <span className="field-label">Rechte je Modul</span>
        {modules
          .filter((m) => m.guestCapable)
          .map((m) => (
            <div key={m.id} className="row-between">
              <span>{m.name}</span>
              <Select
                style={{ width: 240 }}
                value={perms[m.id] ?? 'none'}
                onChange={(e) => setPerms({ ...perms, [m.id]: e.target.value as Level })}
              >
                {(['none', ...m.guestLevels] as Level[]).map((l) => (
                  <option key={l} value={l}>
                    {LEVEL_LABEL[l]}
                  </option>
                ))}
              </Select>
            </div>
          ))}
      </div>
      <div className="grid">
        <Field label={guest?.hasPassword ? 'Neues Passwort (optional)' : 'Passwort (optional)'} hint="Mindestens 10 Zeichen.">
          <Input type="text" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        </Field>
        <Field label="Gültig bis (optional)">
          <Input type="date" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} />
        </Field>
      </div>
      {guest?.hasPassword && (
        <Check checked={removePw} onChange={setRemovePw}>
          Passwort entfernen
        </Check>
      )}
      <ErrorNote error={save.error} />
      <div className="row">
        <Button variant="primary" busy={save.busy} disabled={!f.label.trim()} onClick={() => save.run()}>
          {guest ? 'Speichern' : 'Anlegen und Link erzeugen'}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </Modal>
  );
}

function Members({ projectId }: { projectId: string }) {
  const users = useLoad(() => api.get<{ id: string; name: string; email: string }[]>('/api/users'));
  const members = useLoad(() => api.get<{ id: string }[]>(`/api/projects/${projectId}/members`), [projectId]);
  const { toast } = useSession();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const ids = chosen ?? (members.data ?? []).map((m) => m.id);
  const save = useAction(async () => {
    await api.put(`/api/projects/${projectId}/members`, { userIds: ids });
    toast('Team gespeichert');
  });
  return (
    <Card title="VOGELE-Team im Projekt">
      <p className="muted small">Admins sehen alle Projekte. Mitarbeiter sehen nur Projekte, in denen sie eingetragen sind.</p>
      <div className="stack" style={{ gap: 8 }}>
        {(users.data ?? []).map((u) => (
          <Check key={u.id} checked={ids.includes(u.id)} onChange={(v) => setChosen(v ? [...ids, u.id] : ids.filter((x) => x !== u.id))}>
            {u.name} <span className="muted small">{u.email}</span>
          </Check>
        ))}
      </div>
      <ErrorNote error={save.error} />
      <div style={{ marginTop: 12 }}>
        <Button busy={save.busy} onClick={() => save.run()}>
          Team speichern
        </Button>
      </div>
    </Card>
  );
}

function Audit({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const audit = useLoad(() => (open ? api.get<any[]>(`/api/projects/${projectId}/audit`) : Promise.resolve([])), [open, projectId]);
  const storage = useLoad(() => api.get<{ count: number; bytes: number }>(`/api/projects/${projectId}/storage`), [projectId]);
  return (
    <Card
      title="Protokoll"
      actions={
        <Button variant="ghost" onClick={() => setOpen(!open)}>
          {open ? 'Ausblenden' : 'Anzeigen'}
        </Button>
      }
    >
      <p className="muted small">
        Wer hat wann was getan. Speicher: {storage.data ? `${storage.data.count} Dateien, ${fmtSize(storage.data.bytes)}` : '…'}
      </p>
      {open &&
        (audit.loading ? (
          <Spinner />
        ) : (
          <table className="table">
            <tbody>
              {(audit.data ?? []).map((a) => (
                <tr key={a.id}>
                  <td className="small muted" style={{ whiteSpace: 'nowrap' }}>
                    {fmtDate(a.at)}
                  </td>
                  <td className="small">{a.actorName || '–'}</td>
                  <td className="small">
                    <code>{a.action}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </Card>
  );
}

function Danger({ data, onChange }: { data: ProjectData; onChange: () => void }) {
  const { principal } = useSession();
  const nav = useNavigate();
  const p = data.project;
  const [confirm, setConfirm] = useState('');
  const archive = useAction(async () => {
    await api.patch(`/api/projects/${p.id}`, { archived: !p.archived });
    onChange();
  });
  const remove = useAction(async () => {
    await api.del(`/api/projects/${p.id}?confirm=${encodeURIComponent(confirm)}`);
    nav('/');
  });
  const isAdmin = principal?.kind === 'user' && principal.role === 'admin';
  return (
    <Card title="Archivieren und löschen">
      <div className="stack">
        <div className="row-between">
          <span className="muted small">Archivierte Projekte sind nur noch lesbar, Kundenlinks bleiben bestehen.</span>
          <Button busy={archive.busy} onClick={() => archive.run()}>
            {p.archived ? 'Wiederherstellen' : 'Archivieren'}
          </Button>
        </div>
        {isAdmin && (
          <div className="row-between">
            <span className="muted small">
              Endgültig löschen mit allen Inhalten, Dateien und Zugängen. Zum Bestätigen <code>{p.slug}</code> eingeben.
            </span>
            <div className="row">
              <Input style={{ width: 200 }} value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Bestätigung" />
              <Button variant="danger" disabled={confirm !== p.slug} busy={remove.busy} onClick={() => remove.run()}>
                Löschen
              </Button>
            </div>
          </div>
        )}
        <ErrorNote error={archive.error || remove.error} />
      </div>
    </Card>
  );
}
