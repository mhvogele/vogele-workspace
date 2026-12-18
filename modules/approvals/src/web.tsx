/** Freigaben – Oberfläche: Entwurf ansehen, im Bild markieren, freigeben oder Änderung wünschen */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { defineWebModule, type ApiClient, type GuestTools, type ModuleViewProps } from '@vw/sdk/web';
import type { PublicGuest } from '@vw/sdk/shared';
import { allows } from '@vw/sdk/shared';
import {
  RichText,
  RichView,
  useDialog,
  Badge,
  Button,
  Card,
  Check,
  CopyField,
  Empty,
  ErrorNote,
  Field,
  FileButton,
  Input,
  Modal,
  Select,
  Spinner,
  TextArea,
  fmtDate,
  fmtSize,
  useAction,
  useLoad,
  clickable
} from '@vw/ui';
import { renderPdf } from './pdf';

interface Version {
  id: string;
  number: number;
  fileName: string;
  mime: string;
  size: number;
  sha256: string;
  note: string;
  createdByName: string;
  createdAt: string;
  url: string;
}
interface Mark {
  id: string;
  versionId: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  authorName: string;
  authorKind: string;
  resolved: boolean;
  createdAt: string;
  mine: boolean;
}
interface Decision {
  id: string;
  versionId: string;
  versionNumber: number;
  decision: 'approved' | 'changes';
  comment: string;
  name: string;
  createdAt: string;
  sha256: string;
  ip?: string;
  userAgent?: string;
  principalKind?: string;
}
interface Item {
  id: string;
  title: string;
  description: string;
  status: 'open' | 'approved' | 'changes';
  archived: boolean;
  dueDate: string | null;
  updatedAt: string;
  currentVersion: Version | null;
  openMarks: number;
}
interface Send {
  toName: string;
  byName: string;
  versionNumber: number | null;
  createdAt: string;
}
interface ItemFull extends Item {
  versions: Version[];
  marks: Mark[];
  decisions: Decision[];
  sends: Send[];
}

const STATUS: Record<Item['status'], [string, 'neutral' | 'ok' | 'warn']> = {
  open: ['offen', 'neutral'],
  approved: ['freigegeben', 'ok'],
  changes: ['Änderung gewünscht', 'warn']
};
const ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp';

function ApprovalsView(props: ModuleViewProps) {
  const { api, level, subpath, navigate } = props;
  const [archived, setArchived] = useState(false);
  const items = useLoad(() => api.get<Item[]>(`/items${archived ? '?archived=1' : ''}`), [archived]);
  const [creating, setCreating] = useState(false);
  const manage = level === 'manage';
  if (subpath) return <ItemView key={subpath} id={subpath} {...props} onChange={items.reload} />;
  return (
    <div className="stack">
      <div className="row-between">
        {manage ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            Neue Freigabe
          </Button>
        ) : (
          <span className="muted">Entwürfe von VOGELE zur Ansicht und Freigabe.</span>
        )}
        <Check checked={archived} onChange={setArchived}>
          Archivierte zeigen
        </Check>
      </div>
      {items.loading && !items.data ? (
        <Spinner />
      ) : !items.data?.length ? (
        <Empty title="Noch keine Freigaben" />
      ) : (
        <div className="grid">
          {items.data.map((it) => (
            <div key={it.id} className="card project-card" {...clickable(() => navigate(it.id))}>
              {it.currentVersion?.mime.startsWith('image/') ? (
                <img
                  src={it.currentVersion.url}
                  alt=""
                  style={{ width: '100%', height: 160, objectFit: 'contain', background: 'var(--room2)' }}
                />
              ) : (
                <div style={{ height: 160, display: 'grid', placeItems: 'center', background: 'var(--room2)' }} className="muted">
                  {it.currentVersion ? 'PDF' : 'noch kein Entwurf'}
                </div>
              )}
              <div className="row-between">
                <b>{it.title}</b>
                <Badge tone={STATUS[it.status][1]}>{STATUS[it.status][0]}</Badge>
              </div>
              <span className="small muted">
                {it.currentVersion ? `Version ${it.currentVersion.number}` : '–'}
                {it.openMarks ? ` · ${it.openMarks} offene Anmerkungen` : ''}
                {it.dueDate ? ` · bis ${fmtDate(it.dueDate, false)}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={items.error} />
      {creating && (
        <CreateItem
          api={api}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            void items.reload();
            navigate(id);
          }}
        />
      )}
    </div>
  );
}

function CreateItem({ api, onClose, onDone }: { api: ApiClient; onClose: () => void; onDone: (id: string) => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDue] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const save = useAction(async () => {
    const it = await api.post<Item>('/items', { title, description, dueDate: dueDate || null });
    if (file) await api.upload(`/items/${it.id}/versions`, [file]);
    onDone(it.id);
  });
  return (
    <Modal title="Neue Freigabe" onClose={onClose}>
      <Field label="Titel">
        <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="z. B. Logo – Variante A" />
      </Field>
      <Field label="Beschreibung (optional)">
        <RichText
          tools={['B', 'I', '• Liste', '1. Liste']}
          value={description}
          onChange={setDescription}
          label="Beschreibung"
          minHeight={80}
          placeholder="Worauf soll der Kunde achten?"
        />
      </Field>
      <Field label="Freigabe erbeten bis (optional)">
        <Input type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} />
      </Field>
      <div className="row">
        <FileButton accept={ACCEPT} onFiles={(f) => setFile(f[0])}>
          Entwurf wählen (PDF, PNG, JPG)
        </FileButton>
        <span className="small muted">{file?.name}</span>
      </div>
      <ErrorNote error={save.error} />
      <div className="row">
        <Button variant="primary" busy={save.busy} disabled={!title.trim()} onClick={() => save.run()}>
          Anlegen
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </Modal>
  );
}

function ItemView({
  id,
  api,
  level,
  principal,
  navigate,
  toast,
  onChange,
  guests,
  project
}: ModuleViewProps & { id: string; onChange: () => void }) {
  const dialog = useDialog();
  const item = useLoad(() => api.get<ItemFull>(`/items/${id}`), [id]);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const manage = level === 'manage';
  const canComment = allows(level, 'comment');
  const act = useAction(async (fn: () => Promise<unknown>) => {
    await fn();
    await item.reload();
    onChange();
  });
  if (!item.data) return item.loading ? <Spinner /> : <ErrorNote error={item.error} />;
  const current = item.data;
  const version = current.versions.find((v) => v.id === versionId) ?? current.versions[0] ?? null;
  const isCurrent = version?.id === current.versions[0]?.id;
  const marks = current.marks.filter((m) => m.versionId === version?.id);

  /** Neue Version hochladen, vorher optional eine Notiz abfragen */
  const uploadNewVersion = (files: File[]) =>
    act.run(async () => {
      const note = await dialog.prompt('Notiz zur neuen Version', { optional: true, label: 'Notiz (optional)', ok: 'Hochladen' });
      if (note === null) return;
      await api.upload(`/items/${current.id}/versions`, files, { note });
      setVersionId(null);
      toast('Neue Version hochgeladen');
    });
  const toggleArchived = () => act.run(() => api.patch(`/items/${current.id}`, { archived: !current.archived }));
  /** Löschen nur nach Rückfrage; danach zurück zur Liste */
  const deleteItem = () =>
    act.run(async () => {
      if (!(await dialog.confirm('Freigabe mit allen Versionen löschen?', { danger: true }))) return;
      await api.del(`/items/${current.id}`);
      navigate('');
    });
  return (
    <div className="stack">
      <div className="row-between">
        <div className="row">
          <Button variant="ghost" onClick={() => navigate('')}>
            ← Alle Freigaben
          </Button>
          <h2 style={{ margin: 0 }}>{current.title}</h2>
          <Badge tone={STATUS[current.status][1]}>{STATUS[current.status][0]}</Badge>
          {current.archived && <Badge tone="off">archiviert</Badge>}
        </div>
        {manage && (
          <div className="row">
            {guests && current.versions.length > 0 && (
              <Button variant="primary" onClick={() => setSending(true)}>
                An Kunden senden
              </Button>
            )}
            <FileButton accept={ACCEPT} busy={act.busy} onFiles={uploadNewVersion}>
              Neue Version
            </FileButton>
            <a className="btn btn-ghost" href={api.url(`/items/${current.id}/protocol.txt`)}>
              Protokoll
            </a>
            <Button variant="ghost" onClick={toggleArchived}>
              {current.archived ? 'Wiederherstellen' : 'Archivieren'}
            </Button>
            {!current.decisions.length && (
              <Button variant="danger" onClick={deleteItem}>
                Löschen
              </Button>
            )}
          </div>
        )}
      </div>
      {current.description && <RichView className="muted" html={current.description} />}
      {manage && current.sends.length > 0 && (
        <p className="small muted">
          Gesendet:{' '}
          {current.sends
            .slice(0, 3)
            .map((s) => `${s.toName} (${fmtDate(s.createdAt)}${s.versionNumber ? `, V${s.versionNumber}` : ''})`)
            .join(' · ')}
          {current.sends.length > 3 ? ` · und ${current.sends.length - 3} weitere` : ''}
        </p>
      )}
      {sending && guests && (
        <SendDialog
          item={current}
          api={api}
          guests={guests}
          projectName={project.name}
          senderName={principal.name}
          toast={toast}
          onClose={() => setSending(false)}
          onSent={() => {
            void item.reload();
          }}
        />
      )}
      <ErrorNote error={act.error} />
      {!version ? (
        <Empty title="Noch kein Entwurf hochgeladen" />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 24, alignItems: 'start' }}>
          <div className="stack">
            <div className="row-between">
              <div className="row">
                {current.versions.map((v) => (
                  <Button key={v.id} variant={v.id === version.id ? 'primary' : 'ghost'} onClick={() => setVersionId(v.id)}>
                    V{v.number}
                  </Button>
                ))}
              </div>
              <span className="small muted">
                {version.fileName} · {fmtSize(version.size)} · {fmtDate(version.createdAt)}
              </span>
            </div>
            {version.note && <p className="notice">{version.note}</p>}
            {!isCurrent && <p className="notice">Ältere Version. Freigeben lässt sich nur die neueste.</p>}
            <Viewer
              version={version}
              marks={marks}
              active={active}
              setActive={setActive}
              canMark={canComment && isCurrent && !current.archived}
              onMark={(m) => act.run(() => api.post(`/versions/${version.id}/marks`, m))}
            />
          </div>
          <aside className="stack">
            {canComment && isCurrent && !current.archived && (
              <DecisionBox
                item={current}
                version={version}
                defaultName={principal.name}
                onDecide={(b) => act.run(() => api.post(`/items/${current.id}/decide`, b))}
                busy={act.busy}
              />
            )}
            <Card title={`Anmerkungen (${marks.length})`}>
              {!marks.length ? (
                <p className="small muted">
                  {canComment ? 'Klicken Sie in den Entwurf, um eine Stelle zu markieren.' : 'Keine Anmerkungen.'}
                </p>
              ) : (
                <div className="list">
                  {marks.map((m, i) => (
                    <div
                      key={m.id}
                      className="list-item"
                      style={{
                        alignItems: 'flex-start',
                        opacity: m.resolved ? 0.5 : 1,
                        background: active === m.id ? 'var(--surface2)' : undefined
                      }}
                      onMouseEnter={() => setActive(m.id)}
                      onMouseLeave={() => setActive(null)}
                    >
                      <span className="badge">{i + 1}</span>
                      <div className="grow">
                        <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
                        <div className="small muted">
                          {m.authorName} · {fmtDate(m.createdAt)}
                          {m.page > 1 && ` · Seite ${m.page}`}
                        </div>
                      </div>
                      <div className="stack" style={{ gap: 4 }}>
                        {(manage || m.mine) && (
                          <Button variant="ghost" onClick={() => act.run(() => api.patch(`/marks/${m.id}`, { resolved: !m.resolved }))}>
                            {m.resolved ? 'Offen' : 'Erledigt'}
                          </Button>
                        )}
                        {(manage || m.mine) && (
                          <Button variant="ghost" onClick={() => act.run(() => api.del(`/marks/${m.id}`))}>
                            Löschen
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card title="Protokoll">
              {!current.decisions.length ? (
                <p className="small muted">Noch keine Entscheidung.</p>
              ) : (
                current.decisions.map((d) => (
                  <div key={d.id} className="small" style={{ marginBottom: 12 }}>
                    <Badge tone={d.decision === 'approved' ? 'ok' : 'warn'}>{d.decision === 'approved' ? 'freigegeben' : 'Änderung'}</Badge>{' '}
                    <b>V{d.versionNumber}</b> · {d.name}
                    <div className="muted">
                      {fmtDate(d.createdAt)}
                      {d.ip && ` · ${d.ip}`}
                    </div>
                    {d.comment && <div style={{ whiteSpace: 'pre-wrap' }}>{d.comment}</div>}
                  </div>
                ))
              )}
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}

function DecisionBox({
  item,
  version,
  defaultName,
  onDecide,
  busy
}: {
  item: ItemFull;
  version: Version;
  defaultName: string;
  onDecide: (b: Record<string, unknown>) => void;
  busy: boolean;
}) {
  const [name, setName] = useState(defaultName);
  const [comment, setComment] = useState('');
  const [confirm, setConfirm] = useState(false);
  const decided = item.decisions.find((d) => d.versionId === version.id);
  return (
    <Card title="Ihre Entscheidung">
      <div className="stack">
        {decided && (
          <p className="small muted">
            Zu Version {version.number} gibt es bereits eine Entscheidung (
            {decided.decision === 'approved' ? 'freigegeben' : 'Änderung gewünscht'}). Eine neue Entscheidung wird zusätzlich protokolliert.
          </p>
        )}
        <Field label="Ihr Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </Field>
        <Field label="Kommentar">
          <TextArea
            style={{ minHeight: 80 }}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Bei Änderungswünschen: was soll anders werden?"
          />
        </Field>
        <Check checked={confirm} onChange={setConfirm}>
          Ich bin berechtigt, diese Entscheidung zu treffen. Name, Zeitpunkt, Version und IP-Adresse werden protokolliert.
        </Check>
        <div className="row">
          <Button
            variant="primary"
            busy={busy}
            disabled={!confirm || name.trim().length < 2}
            onClick={() => onDecide({ versionId: version.id, decision: 'approved', comment, name, confirm: true })}
          >
            Freigeben
          </Button>
          <Button
            busy={busy}
            disabled={!confirm || name.trim().length < 2}
            onClick={() => onDecide({ versionId: version.id, decision: 'changes', comment, name, confirm: true })}
          >
            Änderung wünschen
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** Bild oder PDF mit Markierungen; Klick setzt eine neue Markierung */
function Viewer({
  version,
  marks,
  active,
  setActive,
  canMark,
  onMark
}: {
  version: Version;
  marks: Mark[];
  active: string | null;
  setActive: (id: string | null) => void;
  canMark: boolean;
  onMark: (m: { page: number; x: number; y: number; text: string }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState<{ page: number; x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    setPages(null);
    setError(null);
    if (version.mime === 'application/pdf')
      renderPdf(version.url, Math.min(1400, box.current?.clientWidth ?? 900)).then(setPages, setError);
    else setPages([version.url]);
  }, [version.id, version.mime, version.url]);
  const click = (page: number) => (e: MouseEvent<HTMLDivElement>) => {
    if (!canMark) return;
    const r = e.currentTarget.getBoundingClientRect();
    setPending({ page, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
    setText('');
  };
  return (
    <div ref={box} className="stack">
      {error ? (
        <ErrorNote error={error} />
      ) : !pages ? (
        <Spinner />
      ) : (
        pages.map((src, i) => (
          <div
            key={i}
            style={{ position: 'relative', cursor: canMark ? 'crosshair' : 'default', background: 'var(--room2)', lineHeight: 0 }}
            onClick={click(i + 1)}
          >
            <img src={src} alt={`Seite ${i + 1}`} style={{ width: '100%', display: 'block' }} draggable={false} />
            {marks
              .filter((m) => m.page === i + 1)
              .map((m) => {
                const n = marks.indexOf(m) + 1;
                return (
                  <span
                    key={m.id}
                    title={m.text}
                    onMouseEnter={() => setActive(m.id)}
                    onMouseLeave={() => setActive(null)}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: 'absolute',
                      left: `${m.x * 100}%`,
                      top: `${m.y * 100}%`,
                      transform: 'translate(-50%,-50%)',
                      width: 28,
                      height: 28,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      font: '600 13px/1 Commissioner, sans-serif',
                      background: m.resolved ? 'var(--dim)' : active === m.id ? '#fff' : 'var(--warn)',
                      color: '#111',
                      boxShadow: '0 2px 10px rgba(0,0,0,.5)',
                      border: '2px solid #111'
                    }}
                  >
                    {n}
                  </span>
                );
              })}
            {pending?.page === i + 1 && (
              <span
                style={{
                  position: 'absolute',
                  left: `${pending.x * 100}%`,
                  top: `${pending.y * 100}%`,
                  transform: 'translate(-50%,-50%)',
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  background: '#fff',
                  border: '2px solid #111'
                }}
              />
            )}
          </div>
        ))
      )}
      {pending && (
        <Modal title="Anmerkung an dieser Stelle" onClose={() => setPending(null)}>
          <TextArea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Was soll hier anders werden?" />
          <div className="row">
            <Button
              variant="primary"
              disabled={!text.trim()}
              onClick={() => {
                onMark({ ...pending, text });
                setPending(null);
              }}
            >
              Speichern
            </Button>
            <Button variant="ghost" onClick={() => setPending(null)}>
              Abbrechen
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * Freigabe an einen Kunden schicken: Kundenzugang wählen oder anlegen, Link erzeugen, der direkt
 * auf diese Freigabe führt, und einen fertigen E-Mail-Text kopieren oder im Mailprogramm öffnen.
 * Es wird nichts automatisch verschickt (kein Mailserver nötig).
 */
function SendDialog({
  item,
  api,
  guests,
  projectName,
  senderName,
  toast,
  onClose,
  onSent
}: {
  item: ItemFull;
  api: ApiClient;
  guests: GuestTools;
  projectName: string;
  senderName: string;
  toast: (m: string) => void;
  onClose: () => void;
  onSent: () => void;
}) {
  const list = useLoad(() => guests.list());
  const usable = (list.data ?? []).filter((g) => !g.revokedAt && !(g.expiresAt && new Date(g.expiresAt) < new Date()));
  const [pick, setPick] = useState<string>('');
  const [fresh, setFresh] = useState({ name: '', email: '' });
  const [link, setLink] = useState('');
  const [to, setTo] = useState<{ name: string; email: string } | null>(null);
  const [text, setText] = useState('');
  const chosen = usable.find((g) => g.id === pick) ?? null;
  const isNew = pick === 'neu' || (list.data && usable.length === 0);
  const canDecide = (g: PublicGuest) => g.permissions.approvals === 'comment';

  const make = useAction(async () => {
    let raw: string, name: string, email: string;
    if (isNew) {
      if (!fresh.name.trim()) throw new Error('Bitte den Namen des Kunden angeben.');
      const r = await guests.create({
        label: fresh.name.trim(),
        name: fresh.name.trim(),
        email: fresh.email.trim(),
        permissions: { approvals: 'comment' }
      });
      raw = r.link;
      name = fresh.name.trim();
      email = fresh.email.trim();
    } else {
      if (!chosen) throw new Error('Bitte einen Kundenzugang wählen.');
      if (!canDecide(chosen)) await guests.setPermissions(chosen.id, { approvals: 'comment' });
      raw = await guests.renewLink(chosen.id);
      name = chosen.name || chosen.label;
      email = chosen.email;
    }
    const url = guests.deepLink(raw, `approvals/${item.id}`);
    const v = item.versions[0];
    setLink(url);
    setTo({ name, email });
    setText(
      `Guten Tag ${name},\n\nfür „${projectName}“ liegt ein neuer Entwurf zur Freigabe bereit: ${item.title}${v ? ` (Version ${v.number})` : ''}.\n\nÜber diesen Link können Sie ihn ansehen, direkt im Entwurf Anmerkungen setzen und ihn freigeben oder Änderungen wünschen:\n${url}\n\n${item.dueDate ? `Wir freuen uns über eine Rückmeldung bis ${fmtDate(item.dueDate, false)}.\n\n` : ''}Viele Grüße\n${senderName}\nVOGELE`
    );
    await api.post(`/items/${item.id}/sent`, { toName: name });
    onSent();
  });
  const subject = `Freigabe: ${item.title}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('E-Mail-Text kopiert');
    } catch {
      toast('Kopieren nicht möglich, bitte markieren und kopieren');
    }
  };

  return (
    <Modal title="Freigabe an Kunden senden" onClose={onClose} wide>
      {!link ? (
        <div className="stack">
          {list.loading ? (
            <Spinner />
          ) : (
            <>
              {usable.length > 0 && (
                <Field label="Kundenzugang">
                  <Select value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">Bitte wählen …</option>
                    {usable.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name || g.label}
                        {g.email ? ` · ${g.email}` : ''}
                        {canDecide(g) ? '' : ' (darf noch nicht freigeben)'}
                      </option>
                    ))}
                    <option value="neu">+ Neuer Kundenzugang …</option>
                  </Select>
                </Field>
              )}
              {isNew && (
                <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                  <Field label="Name des Kunden">
                    <Input
                      autoFocus
                      value={fresh.name}
                      onChange={(e) => setFresh({ ...fresh, name: e.target.value })}
                      placeholder="z. B. Erika Muster"
                    />
                  </Field>
                  <Field label="E-Mail (optional)">
                    <Input type="email" value={fresh.email} onChange={(e) => setFresh({ ...fresh, email: e.target.value })} />
                  </Field>
                </div>
              )}
              {chosen && (
                <p className="small muted">
                  Für {chosen.name || chosen.label} entsteht ein neuer Link. Der bisherige Link dieser Person funktioniert danach nicht
                  mehr.{canDecide(chosen) ? '' : ' Der Zugang darf danach auch Freigaben erteilen.'}
                </p>
              )}
              {isNew && (
                <p className="small muted">
                  Der neue Zugang sieht in diesem Projekt nur die Freigaben und darf markieren und entscheiden. Weitere Rechte unter
                  Einstellungen → Kundenzugänge.
                </p>
              )}
            </>
          )}
          <ErrorNote error={list.error || make.error} />
          <div className="row">
            <Button variant="primary" busy={make.busy} disabled={!isNew && !chosen} onClick={() => make.run()}>
              Link und E-Mail-Text erzeugen
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Abbrechen
            </Button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <CopyField value={link} label="Link direkt zur Freigabe" />
          <Field label={`E-Mail an ${to?.name ?? ''}`}>
            <TextArea style={{ minHeight: 230 }} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="row">
            <Button variant="primary" onClick={copy}>
              Text kopieren
            </Button>
            <a
              className="btn"
              href={`mailto:${encodeURIComponent(to?.email ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`}
            >
              Im E-Mail-Programm öffnen
            </a>
            <Button variant="ghost" onClick={onClose}>
              Fertig
            </Button>
          </div>
          <p className="small muted">Der Versand ist vermerkt. Sobald der Kunde entscheidet, steht es hier im Protokoll.</p>
        </div>
      )}
    </Modal>
  );
}

export default defineWebModule({ id: 'approvals', name: 'Freigaben', icon: 'check', View: ApprovalsView });
