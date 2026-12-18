/**
 * V-SPACE – Oberfläche: Präsentationen anlegen, Stationen bearbeiten, Vorschau,
 * mit Claude entwerfen, teilen und exportieren. Das Framework selbst ist nicht editierbar.
 */
import { useRef, useState } from 'react';
import { defineWebModule, type ApiClient, type ModuleViewProps } from '@vw/sdk/web';
import {
  RichText,
  useDialog,
  ConflictHint,
  usePresence,
  PresenceBar,
  HistoryPanel,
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
  useAction,
  useLoad,
  clickable
} from '@vw/ui';
import type { DeckInput, Station } from './config';
import './vspace.css';

/** Editor-HTML in die Auszeichnungen, die das Framework kennt: <b>, <em>, <br> */
const toFw = (html: string) =>
  html
    .replace(/<strong>/g, '<b>')
    .replace(/<\/strong>/g, '</b>')
    .replace(/<i>/g, '<em>')
    .replace(/<\/i>/g, '</em>')
    .replace(/<\/?u>/g, '');
/** Absätze (Liste von Zeilen mit Auszeichnung) als Editor-HTML und zurück */
const parasToHtml = (v: string[] | undefined) => (v ?? []).map((x) => `<p>${x}</p>`).join('');
const htmlToParas = (html: string) => {
  const out: string[] = [];
  const re = /<(p|h2|h3|h6|li)(?: [^>]*)?>([\s\S]*?)<\/\1>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const t = toFw(m[2]).trim();
    if (t) out.push(t);
  }
  // Text ohne Absatz (direkt getippt)
  if (!out.length && html.trim()) out.push(toFw(html.replace(/<\/?(ul|ol)[^>]*>/g, '')).trim());
  return out;
};
const FW_TOOLS = ['B', 'I'];

interface Deck extends DeckInput {
  id: string;
  visible: boolean;
  updatedAt: string;
  updatedByName: string;
  viewUrl: string;
  images: { id: string; path: string; name: string; url: string }[];
  shareUrl?: string | null;
  shareExpiresAt?: string | null;
  exportUrl?: string;
}
interface Info {
  framework: { version: string; commit: string };
  team: { key: string; name: string; role: string }[];
}

function VspaceView(props: ModuleViewProps) {
  const { api, level, subpath, navigate } = props;
  const decks = useLoad(() => api.get<Deck[]>('/decks'));
  const info = useLoad(() => api.get<Info>('/info'));
  const [creating, setCreating] = useState(false);
  const [round, setRound] = useState(0);
  const manage = level === 'manage';
  const current = decks.data?.find((d) => d.id === subpath);
  if (decks.loading && !decks.data) return <Spinner />;
  if (current && manage && info.data)
    return (
      <DeckEditor
        key={`${current.id}-${round}`}
        deck={current}
        info={info.data}
        {...props}
        onChange={decks.reload}
        onReset={async () => {
          await decks.reload();
          setRound((x) => x + 1);
        }}
      />
    );
  if (current) return <DeckWatch deck={current} onBack={() => navigate('')} />;
  return (
    <div className="stack">
      <div className="row-between">
        {manage ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            Neue Präsentation
          </Button>
        ) : (
          <span className="muted">Präsentationen von VOGELE.</span>
        )}
        {info.data && <span className="small muted">V-SPACE-Framework {info.data.framework.version}</span>}
      </div>
      {!decks.data?.length ? (
        <Empty title="Noch keine Präsentationen" />
      ) : (
        <div className="list">
          {decks.data.map((d) => (
            <div key={d.id} className="list-item is-link" {...clickable(() => navigate(d.id))}>
              <div className="grow">
                <b>{d.title}</b>
                <div className="small muted">
                  {d.clientName} · {d.anlass} · {fmtDate(d.datum, false)} · {d.stations.length} Stationen
                </div>
              </div>
              {manage && (d.visible ? <Badge tone="ok">für Kunden sichtbar</Badge> : <Badge>intern</Badge>)}
              {manage && d.shareUrl && <Badge tone="info">Link aktiv</Badge>}
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={decks.error || info.error} />
      {creating && info.data && (
        <CreateDeck
          api={api}
          info={info.data}
          defaultClient={props.project.client}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            void decks.reload();
            navigate(id);
          }}
        />
      )}
    </div>
  );
}

function CreateDeck({
  api,
  info,
  defaultClient,
  onClose,
  onDone
}: {
  api: ApiClient;
  info: Info;
  defaultClient: string;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const [f, setF] = useState({ title: '', clientName: defaultClient, contact: info.team[0]?.key ?? '' });
  const save = useAction(async () => onDone((await api.post<Deck>('/decks', f)).id));
  return (
    <Modal title="Neue Präsentation" onClose={onClose}>
      <Field label="Thema / Projekt">
        <Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="z. B. Markenstrategie 2027" />
      </Field>
      <Field label="Kunde (exakte Schreibweise)">
        <Input value={f.clientName} onChange={(e) => setF({ ...f, clientName: e.target.value })} />
      </Field>
      <Field label="Ansprechpartner">
        <Select value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })}>
          {info.team.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name} – {t.role}
            </option>
          ))}
        </Select>
      </Field>
      <ErrorNote error={save.error} />
      <div className="row">
        <Button variant="primary" busy={save.busy} disabled={!f.title.trim() || !f.clientName.trim()} onClick={() => save.run()}>
          Anlegen
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </Modal>
  );
}

/** Ansicht für Kunden */
function DeckWatch({ deck, onBack }: { deck: Deck; onBack: () => void }) {
  return (
    <div className="stack">
      <div className="row-between">
        <div className="row">
          <Button variant="ghost" onClick={onBack}>
            ← Alle Präsentationen
          </Button>
          <h2 style={{ margin: 0 }}>{deck.title}</h2>
        </div>
        <a className="btn btn-primary" href={deck.viewUrl} target="_blank" rel="noopener">
          Im Vollbild öffnen
        </a>
      </div>
      <iframe
        title={deck.title}
        src={deck.viewUrl}
        style={{ width: '100%', aspectRatio: '16 / 9', border: '1px solid var(--line)', background: '#000' }}
        allow="autoplay; fullscreen"
        allowFullScreen
      />
    </div>
  );
}

const TEXT_HINT = "Erlaubt: <b>fett</b>, <em>kursiv</em>, <span class='l'>light</span>, <br> für Zeilenumbruch.";

/** Folientitel aus dem Dateinamen: „02_Moodboard-final.png“ → „Moodboard final“ */
const titleFromFile = (name: string) =>
  (
    name
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/^[\d\s._-]+/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Folie'
  ).slice(0, 80);
const SLIDE_TYPES = 'image/png,image/jpeg,image/webp';
const stationLabel = (s: Station) =>
  s.type === 'welcome'
    ? 'Begrüßung'
    : s.type === 'outro'
      ? 'Abschluss'
      : s.type === 'image'
        ? 'Bildfolie'
        : s.layout === 'split'
          ? 'Text + Bild'
          : 'Text';

function DeckEditor({
  deck,
  info,
  api,
  navigate,
  aiEnabled,
  toast,
  onChange,
  onReset,
  presence
}: ModuleViewProps & { deck: Deck; info: Info; onChange: () => void; onReset: () => Promise<void> }) {
  const dialog = useDialog();
  const [d, setD] = useState<DeckInput>(() => ({
    title: deck.title,
    clientName: deck.clientName,
    anlass: deck.anlass,
    datum: deck.datum,
    duration: deck.duration,
    contact: deck.contact,
    feedbackTo: deck.feedbackTo,
    logo: deck.logo,
    stations: deck.stations
  }));
  const [open, setOpen] = useState<number | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [panel, setPanel] = useState<'share' | 'claude' | 'history' | null>(null);
  const dirty =
    JSON.stringify(d) !==
    JSON.stringify({
      title: deck.title,
      clientName: deck.clientName,
      anlass: deck.anlass,
      datum: deck.datum,
      duration: deck.duration,
      contact: deck.contact,
      feedbackTo: deck.feedbackTo,
      logo: deck.logo,
      stations: deck.stations
    });
  const viewers = usePresence(presence, `deck:${deck.id}`, dirty);
  const save = useAction(async (data?: DeckInput, msg?: string) => {
    await api.put(`/decks/${deck.id}`, { ...(data ?? d), baseUpdatedAt: deck.updatedAt });
    toast(msg ?? 'Gespeichert');
    setFrameKey((k) => k + 1);
    onChange();
  });
  const [dropOver, setDropOver] = useState(false);
  /** Jedes Bild wird eine Folie (vor dem Abschluss) und die Präsentation wird direkt gespeichert. */
  const addImageSlides = useAction(async (files: File[]) => {
    const imgs = files.filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
    if (!imgs.length) {
      toast('Bitte PNG, JPG oder WebP wählen.');
      return;
    }
    if (d.stations.length + imgs.length > 30) {
      toast(`Höchstens 30 Folien pro Präsentation (jetzt ${d.stations.length}).`);
      return;
    }
    imgs.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
    const up = await api.upload<{ path: string; name: string }[]>(`/decks/${deck.id}/images`, imgs);
    const added: Station[] = up.map((u) => ({ type: 'image', title: titleFromFile(u.name), kicker: '', headline: '', src: u.path }));
    const st = [...d.stations];
    st.splice(st.length - 1, 0, ...added);
    const next = { ...d, stations: st };
    setD(next);
    setOpen(null);
    await save.run(next, `${added.length} ${added.length === 1 ? 'Folie' : 'Folien'} hinzugefügt und gespeichert`);
  });
  const act = useAction(async (fn: () => Promise<unknown>) => {
    await fn();
    onChange();
  });
  const setS = (i: number, s: Partial<Station>) =>
    setD({ ...d, stations: d.stations.map((x, j) => (j === i ? ({ ...x, ...s } as Station) : x)) });
  const move = (i: number, dir: number) => {
    const st = [...d.stations];
    const [s] = st.splice(i, 1);
    st.splice(i + dir, 0, s);
    setD({ ...d, stations: st });
  };
  const addSlide = (variant: 'text' | 'split' | 'formula' | 'claim' | 'quote') => {
    const base = { type: 'cx' as const, title: 'Neue Folie', kicker: 'Neue Folie' };
    const s: Station =
      variant === 'split'
        ? { ...base, layout: 'split', headline: 'Überschrift', lead: 'Einleitung.', body: ['Absatz.'], image: 'img/platzhalter.jpg' }
        : variant === 'formula'
          ? {
              ...base,
              layout: 'text',
              headline: 'Überschrift',
              lead: 'Die zentrale Aussage lautet:',
              formula: "<span class='l'>Aussage</span> <b>in einer Zeile</b>",
              columns: true,
              body: ['Linke Spalte.', 'Rechte Spalte.']
            }
          : variant === 'claim'
            ? {
                ...base,
                layout: 'text',
                bare: true,
                claim: true,
                formula: "<b>marke</b> <span class='l'>–</span><br><em class='l'>claim in einer zweiten Zeile.</em>"
              }
            : variant === 'quote'
              ? {
                  ...base,
                  layout: 'text',
                  sideQuote: true,
                  headline: 'Überschrift',
                  lead: 'Einleitung:',
                  quote: ['<b>Erste Zeile hervorgehoben.</b>', 'Absatz.']
                }
              : { ...base, layout: 'text', headline: 'Überschrift', lead: 'Einleitung.', body: ['Absatz.'] };
    const st = [...d.stations];
    st.splice(st.length - 1, 0, s);
    setD({ ...d, stations: st });
    setOpen(st.length - 2);
  };
  const logoInput = useRef<HTMLInputElement>(null);
  const readLogo = (f: File) => {
    if (f.size > 280_000) {
      toast('Logo bitte unter 280 KB (am besten SVG).');
      return;
    }
    const r = new FileReader();
    r.onload = () => setD((x) => ({ ...x, logo: String(r.result) }));
    r.readAsDataURL(f);
  };
  return (
    <div className="stack full-bleed">
      <div className="row-between">
        <div className="row">
          <Button variant="ghost" onClick={() => navigate('')}>
            ← Alle Präsentationen
          </Button>
          <h2 style={{ margin: 0 }}>{deck.title}</h2>
          {deck.visible ? <Badge tone="ok">für Kunden sichtbar</Badge> : <Badge>intern</Badge>}
        </div>
        <div className="row">
          {aiEnabled && <Button onClick={() => setPanel('claude')}>Mit Claude entwerfen</Button>}
          <Button onClick={() => setPanel('share')}>Teilen</Button>
          <Button variant="ghost" onClick={() => setPanel('history')}>
            Verlauf
          </Button>
          <a className="btn" href={deck.exportUrl}>
            Export (ZIP)
          </a>
          <Button variant="primary" busy={save.busy} disabled={!dirty} onClick={() => save.run(d)}>
            Speichern
          </Button>
        </div>
      </div>
      <PresenceBar viewers={viewers} />
      <ErrorNote error={save.error || act.error || addImageSlides.error} />
      <ConflictHint error={save.error} onReload={onReset} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(380px, 520px) minmax(0, 1fr)', gap: 20, alignItems: 'start' }}>
        <div className="stack">
          <Card title={`Folien (${d.stations.length})`}>
            <div className="stack" style={{ gap: 8 }}>
              <div
                className={`vs-drop${dropOver ? ' over' : ''}`}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('Files')) {
                    e.preventDefault();
                    setDropOver(true);
                  }
                }}
                onDragLeave={() => setDropOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropOver(false);
                  const f = [...e.dataTransfer.files];
                  if (f.length) void addImageSlides.run(f);
                }}
              >
                <div>
                  <b>Folien aus Bildern</b>
                  <div className="small muted">
                    PNG oder JPG hierher ziehen. Jedes Bild wird eine Folie, sortiert nach Dateiname. Am besten 16:9 (1920 × 1080 px),
                    höchstens 8 MB.
                  </div>
                </div>
                <FileButton accept={SLIDE_TYPES} multiple busy={addImageSlides.busy} onFiles={(f) => void addImageSlides.run(f)}>
                  Bilder wählen
                </FileButton>
              </div>
              {d.stations.map((s, i) => (
                <div key={i} className="card" style={{ padding: 12, background: 'var(--room2)' }}>
                  <div className="row-between">
                    <button className="btn btn-ghost" style={{ padding: 0, border: 0 }} onClick={() => setOpen(open === i ? null : i)}>
                      <span className="label" style={{ marginRight: 8 }}>
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {s.type === 'image' && <img className="vs-thumb" src={`${deck.viewUrl}${s.src}`} alt="" />}
                      {s.title || '(ohne Titel)'} <span className="small muted">· {stationLabel(s)}</span>
                    </button>
                    {(s.type === 'cx' || s.type === 'image') && (
                      <div className="row">
                        <Button variant="ghost" disabled={i <= 1} onClick={() => move(i, -1)} aria-label="nach oben">
                          ↑
                        </Button>
                        <Button variant="ghost" disabled={i >= d.stations.length - 2} onClick={() => move(i, 1)} aria-label="nach unten">
                          ↓
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setD({ ...d, stations: d.stations.filter((_, j) => j !== i) });
                            setOpen(null);
                          }}
                        >
                          ×
                        </Button>
                      </div>
                    )}
                  </div>
                  {open === i && (
                    <StationForm
                      station={s}
                      onChange={(x) => setS(i, x)}
                      images={deck.images}
                      api={api}
                      deckId={deck.id}
                      onUploaded={onChange}
                    />
                  )}
                </div>
              ))}
              <div className="row">
                <span className="label">Textfolie:</span>
                <Button variant="ghost" onClick={() => addSlide('text')}>
                  + Text
                </Button>
                <Button variant="ghost" onClick={() => addSlide('split')}>
                  + Text und Bild
                </Button>
                <Button variant="ghost" onClick={() => addSlide('formula')}>
                  + Kernaussage
                </Button>
                <Button variant="ghost" onClick={() => addSlide('claim')}>
                  + Claim
                </Button>
                <Button variant="ghost" onClick={() => addSlide('quote')}>
                  + Langer Text
                </Button>
              </div>
              <p className="small muted">{TEXT_HINT}</p>
            </div>
          </Card>
          <details className="card vs-frame">
            <summary className="label">Rahmen: Titel, Kunde, Datum, Ansprechpartner, Logo</summary>
            <div className="stack">
              <Field label="Projekt / Thema">
                <Input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} />
              </Field>
              <Field label="Kunde">
                <Input value={d.clientName} onChange={(e) => setD({ ...d, clientName: e.target.value })} />
              </Field>
              <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <Field label="Anlass">
                  <Input value={d.anlass} onChange={(e) => setD({ ...d, anlass: e.target.value })} />
                </Field>
                <Field label="Datum">
                  <Input type="date" value={d.datum} onChange={(e) => setD({ ...d, datum: e.target.value })} />
                </Field>
                <Field label="Dauer">
                  <Input value={d.duration} onChange={(e) => setD({ ...d, duration: e.target.value })} />
                </Field>
                <Field label="Ansprechpartner">
                  <Select value={d.contact} onChange={(e) => setD({ ...d, contact: e.target.value })}>
                    {info.team.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Feedback an">
                <Input type="email" value={d.feedbackTo} onChange={(e) => setD({ ...d, feedbackTo: e.target.value })} />
              </Field>
              <Field label="Logo / Key Visual" hint="SVG in Dunkelgrau #2e2f2f empfohlen. Leer = Platzhalter.">
                <div className="row">
                  {d.logo && <img src={d.logo} alt="Logo" style={{ height: 36, background: '#fff', padding: 4 }} />}
                  <input
                    ref={logoInput}
                    type="file"
                    hidden
                    accept="image/svg+xml,image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) readLogo(f);
                    }}
                  />
                  <Button onClick={() => logoInput.current?.click()}>{d.logo ? 'Ändern' : 'Hochladen'}</Button>
                  {d.logo && (
                    <Button variant="ghost" onClick={() => setD({ ...d, logo: '' })}>
                      Entfernen
                    </Button>
                  )}
                </div>
              </Field>
            </div>
          </details>
        </div>
        <div className="stack" style={{ position: 'sticky', top: 80 }}>
          <div className="row-between">
            <span className="label">Vorschau {dirty && '(erst nach dem Speichern aktuell)'}</span>
            <a className="small" href={deck.viewUrl} target="_blank" rel="noopener">
              Vollbild ↗
            </a>
          </div>
          <iframe
            key={frameKey}
            title="Vorschau"
            src={deck.viewUrl}
            style={{ width: '100%', aspectRatio: '16 / 10', border: '1px solid var(--line)', background: '#000' }}
            allow="autoplay; fullscreen"
            allowFullScreen
          />
          <p className="small muted">
            Raum, Animation, Ton und Navigation kommen unverändert aus dem V-SPACE-Framework {info.framework.version}. Hier ändern Sie nur
            die Inhalte.
          </p>
        </div>
      </div>
      {panel === 'history' && (
        <HistoryPanel<DeckInput>
          load={() => api.get(`/decks/${deck.id}/history`)}
          loadOne={(rid) => api.get(`/decks/${deck.id}/history/${rid}`)}
          preview={(x) => (
            <>
              <b>{x.title}</b> · {x.clientName}
              {'\n\n'}
              {x.stations.map((st, i) => `${i + 1}. ${'kicker' in st && st.kicker ? st.kicker : st.type}`).join('\n')}
            </>
          )}
          canRestore
          onRestore={async (rid) => {
            await api.post(`/decks/${deck.id}/restore/${rid}`, { baseUpdatedAt: deck.updatedAt });
            toast('Fassung wiederhergestellt');
            await onReset();
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'share' && <SharePanel deck={deck} api={api} onClose={() => setPanel(null)} act={act.run} />}
      {panel === 'claude' && (
        <ClaudePanel
          deck={deck}
          api={api}
          imageSlides={d.stations.filter((s) => s.type === 'image').length}
          onClose={() => setPanel(null)}
          onApply={(stations, mode) => {
            const keep = d.stations.filter((s) => s.type === 'image');
            const drafted = stations.filter((s) => s.type === 'cx');
            const next =
              mode === 'replace'
                ? [stations[0], ...drafted, ...keep, stations[stations.length - 1]]
                : [...d.stations.slice(0, -1), ...drafted, d.stations[d.stations.length - 1]];
            setD({ ...d, stations: next.slice(0, 30) });
            setPanel(null);
            toast('Entwurf übernommen – prüfen und speichern');
          }}
        />
      )}
      {/* Löschen bewusst unten und abgesetzt */}
      <div>
        <Button
          variant="danger"
          onClick={() =>
            act.run(async () => {
              if (await dialog.confirm('Präsentation löschen?', { danger: true })) {
                await api.del(`/decks/${deck.id}`);
                navigate('');
              }
            })
          }
        >
          Präsentation löschen
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            act.run(async () => {
              const c = await api.post<Deck>(`/decks/${deck.id}/duplicate`);
              navigate(c.id);
            })
          }
        >
          Duplizieren
        </Button>
      </div>
    </div>
  );
}

function StationForm({
  station: s,
  onChange,
  images,
  api,
  deckId,
  onUploaded
}: {
  station: Station;
  onChange: (s: Partial<Station>) => void;
  images: Deck['images'];
  api: ApiClient;
  deckId: string;
  onUploaded: () => void;
}) {
  const up = useAction(async (files: File[]) => {
    const r = await api.upload<{ path: string }[]>(`/decks/${deckId}/images`, files.slice(0, 1));
    onChange((s.type === 'image' ? { src: r[0].path } : { image: r[0].path }) as Partial<Station>);
    onUploaded();
  });
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Titel (Navigation)">
          <Input value={s.title} onChange={(e) => onChange({ title: e.target.value })} />
        </Field>
        {s.type !== 'welcome' && (
          <Field label={s.type === 'image' ? 'Kicker (unten links)' : 'Kicker'}>
            <Input value={(s as any).kicker ?? ''} onChange={(e) => onChange({ kicker: e.target.value } as any)} />
          </Field>
        )}
      </div>
      {s.type === 'image' ? (
        <>
          <Field label="Text auf dem Bild (optional)" hint="Meist leer lassen, wenn das Bild schon fertig gestaltet ist.">
            <Input value={s.headline} onChange={(e) => onChange({ headline: e.target.value })} />
          </Field>
          <Field label="Bild">
            <div className="row">
              <Select value={s.src} onChange={(e) => onChange({ src: e.target.value } as Partial<Station>)} style={{ flex: 1 }}>
                {images.map((i) => (
                  <option key={i.id} value={i.path}>
                    {i.name}
                  </option>
                ))}
              </Select>
              <FileButton accept={SLIDE_TYPES} busy={up.busy} onFiles={(f) => up.run(f)}>
                Ersetzen
              </FileButton>
            </div>
          </Field>
          <ErrorNote error={up.error} />
        </>
      ) : s.type !== 'cx' ? (
        <>
          <Field label="Headline">
            <Input value={s.headline} onChange={(e) => onChange({ headline: e.target.value })} />
          </Field>
          <Field label="Text">
            <RichText mode="inline" tools={FW_TOOLS} value={s.text} onChange={(h) => onChange({ text: toFw(h) })} label="Text" />
          </Field>
        </>
      ) : (
        <>
          {!s.bare && (
            <Field label="Headline">
              <Input value={s.headline ?? ''} onChange={(e) => onChange({ headline: e.target.value })} />
            </Field>
          )}
          {!s.bare && (
            <Field label="Lead">
              <Input value={s.lead ?? ''} onChange={(e) => onChange({ lead: e.target.value })} />
            </Field>
          )}
          {(s.formula !== undefined || s.claim) && (
            <Field label={s.claim ? 'Claim' : 'Kernaussage'}>
              <Input value={s.formula ?? ''} onChange={(e) => onChange({ formula: e.target.value })} />
            </Field>
          )}
          {s.body !== undefined && (
            <Field label="Absätze" hint="Enter beginnt einen neuen Absatz.">
              <RichText
                tools={FW_TOOLS}
                value={parasToHtml(s.body)}
                onChange={(h) => onChange({ body: htmlToParas(h) })}
                label="Absätze"
                minHeight={90}
              />
            </Field>
          )}
          {s.quote !== undefined && (
            <Field label="Text (rechte Spalte)" hint="Enter beginnt einen neuen Absatz.">
              <RichText
                tools={FW_TOOLS}
                value={parasToHtml(s.quote)}
                onChange={(h) => onChange({ quote: htmlToParas(h) })}
                label="Text rechte Spalte"
                minHeight={90}
              />
            </Field>
          )}
          {s.layout === 'split' && (
            <Field label="Bild" hint="JPG, max. 1600 px breit.">
              <div className="row">
                <Select value={s.image ?? ''} onChange={(e) => onChange({ image: e.target.value || undefined })} style={{ flex: 1 }}>
                  <option value="img/platzhalter.jpg">Platzhalter</option>
                  {images.map((i) => (
                    <option key={i.id} value={i.path}>
                      {i.name}
                    </option>
                  ))}
                </Select>
                <FileButton accept="image/jpeg,image/png,image/webp" busy={up.busy} onFiles={(f) => up.run(f)}>
                  Hochladen
                </FileButton>
              </div>
            </Field>
          )}
          {s.layout === 'text' && !s.bare && s.quote === undefined && (
            <div className="row">
              <Check checked={!!s.columns} onChange={(v) => onChange({ columns: v || undefined })}>
                Zwei Spalten
              </Check>
              <Field label="Großes Zeichen rechts (optional)">
                <Input style={{ width: 90 }} value={s.glyph ?? ''} onChange={(e) => onChange({ glyph: e.target.value || undefined })} />
              </Field>
            </div>
          )}
          <ErrorNote error={up.error} />
        </>
      )}
    </div>
  );
}

function SharePanel({
  deck,
  api,
  onClose,
  act
}: {
  deck: Deck;
  api: ApiClient;
  onClose: () => void;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  const [expires, setExpires] = useState(deck.shareExpiresAt?.slice(0, 10) ?? '');
  const share = (body: Record<string, unknown>) => act(() => api.post(`/decks/${deck.id}/share`, body));
  return (
    <Modal title="Präsentation teilen" onClose={onClose}>
      <Check checked={deck.visible} onChange={(v) => share({ visible: v })}>
        Im Projekt für Kundenzugänge sichtbar (mit Recht auf V-SPACE)
      </Check>
      <p className="label">Öffentlicher Link (ohne Anmeldung)</p>
      {deck.shareUrl ? (
        <>
          <CopyField value={deck.shareUrl} />
          <Field label="Gültig bis (optional)">
            <div className="copy">
              <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
              <Button onClick={() => share({ expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null })}>
                Übernehmen
              </Button>
            </div>
          </Field>
          <div className="row">
            <Button variant="ghost" onClick={() => share({ link: 'renew' })}>
              Neuer Link
            </Button>
            <Button variant="danger" onClick={() => share({ link: 'remove' })}>
              Link löschen
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button variant="primary" onClick={() => share({ link: 'create' })}>
            Link erzeugen
          </Button>
        </div>
      )}
      <p className="small muted">
        Für den Kundenraum auf einer eigenen Domain: „Export (ZIP)“ herunterladen und den Ordner dort hochladen.
      </p>
    </Modal>
  );
}

function ClaudePanel({
  deck,
  api,
  imageSlides,
  onClose,
  onApply
}: {
  deck: Deck;
  api: ApiClient;
  imageSlides: number;
  onClose: () => void;
  onApply: (s: Station[], mode: 'replace' | 'append') => void;
}) {
  const [briefing, setBriefing] = useState('');
  const [slides, setSlides] = useState(5);
  const [result, setResult] = useState<Station[] | null>(null);
  const draft = useAction(async () =>
    setResult((await api.post<{ stations: Station[] }>(`/decks/${deck.id}/draft`, { briefing, slides })).stations)
  );
  return (
    <Modal title="Mit Claude entwerfen" onClose={onClose} wide>
      <Field label="Briefing" hint="Worum geht es, was ist die Botschaft, welche Punkte sollen vorkommen? Je konkreter, desto besser.">
        <TextArea style={{ minHeight: 160 }} value={briefing} onChange={(e) => setBriefing(e.target.value)} />
      </Field>
      <Field label="Anzahl Inhaltsfolien">
        <Input type="number" min={2} max={12} value={slides} onChange={(e) => setSlides(Number(e.target.value))} style={{ width: 100 }} />
      </Field>
      <ErrorNote error={draft.error} />
      <div className="row">
        <Button variant="primary" busy={draft.busy} disabled={briefing.trim().length < 10} onClick={() => draft.run()}>
          {result ? 'Neu entwerfen' : 'Entwurf erstellen'}
        </Button>
      </div>
      {result && (
        <>
          <div className="list">
            {result.map((s, i) => (
              <div key={i} className="list-item" style={{ alignItems: 'flex-start' }}>
                <span className="label">{String(i + 1).padStart(2, '0')}</span>
                <div className="grow">
                  <b>{s.title}</b>{' '}
                  <span className="small muted">{'headline' in s && s.headline ? `– ${s.headline.replace(/<[^>]+>/g, '')}` : ''}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="row">
            <Button variant="primary" onClick={() => onApply(result, 'replace')}>
              {imageSlides ? 'Textfolien ersetzen' : 'Alle Folien ersetzen'}
            </Button>
            <Button onClick={() => onApply(result, 'append')}>Als neue Folien anhängen</Button>
          </div>
          <p className="small muted">
            {imageSlides ? `Ihre ${imageSlides} Bildfolien bleiben erhalten. ` : ''}Gespeichert wird erst mit „Speichern“.
          </p>
        </>
      )}
    </Modal>
  );
}

export default defineWebModule({ id: 'vspace', name: 'V-SPACE', icon: 'present', View: VspaceView });
