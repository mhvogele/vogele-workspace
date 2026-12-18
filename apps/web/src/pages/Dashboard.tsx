import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ModuleInfo, Project } from '@vw/sdk/shared';
import { RichText, Badge, Button, Check, Empty, ErrorNote, Field, Input, Modal, PALETTE, Spinner, cx, useAction, useLoad } from '@vw/ui';
import { api } from '../api';

/** Projektübersicht nach der Anmeldung (Kacheln, Projekt anlegen). */
export function Dashboard() {
  const projects = useLoad(() => api.get<Project[]>('/api/projects'));
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const list = (projects.data ?? []).filter((p) => showArchived || !p.archived);
  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <p className="label">Übersicht</p>
          <h1>Projekte</h1>
        </div>
        <div className="row">
          <Check checked={showArchived} onChange={setShowArchived}>
            Archivierte zeigen
          </Check>
          <Button variant="primary" onClick={() => setCreating(true)}>
            Neues Projekt
          </Button>
        </div>
      </div>
      {projects.loading ? (
        <Spinner />
      ) : projects.error ? (
        <ErrorNote error={projects.error} />
      ) : list.length === 0 ? (
        <Empty title="Noch keine Projekte">Legen Sie das erste Projekt an, z. B. „GTG Landingpage“.</Empty>
      ) : (
        <div className="grid">
          {list.map((p) => (
            <Link key={p.id} to={`/p/${p.slug}`} className="card project-card" style={{ ['--c' as any]: p.color }}>
              <span className="label">{p.client || '–'}</span>
              <h3>{p.name}</h3>
              <div className="row">
                {p.archived && <Badge tone="off">Archiviert</Badge>}
                {p.aiEnabled && <Badge tone="info">Claude</Badge>}
                <span className="small muted">{p.modules.length} Module</span>
              </div>
            </Link>
          ))}
        </div>
      )}
      {creating && <CreateProject onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateProject({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const modules = useLoad(() => api.get<ModuleInfo[]>('/api/modules'));
  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(PALETTE[0]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const selected = chosen ?? (modules.data ?? []).map((m) => m.id);
  const create = useAction(async () => {
    const p = await api.post<Project>('/api/projects', { name, client, description, color, modules: selected });
    nav(`/p/${p.slug}`);
  });
  return (
    <Modal title="Neues Projekt" onClose={onClose}>
      <Field label="Projektname">
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Website-Relaunch" />
      </Field>
      <Field label="Kunde">
        <Input value={client} onChange={(e) => setClient(e.target.value)} placeholder="z. B. GTG" />
      </Field>
      <Field label="Beschreibung" hint="Hilft auch Claude, den Zusammenhang zu verstehen.">
        <RichText tools={['B', 'I', '• Liste']} value={description} onChange={setDescription} label="Beschreibung" minHeight={70} />
      </Field>
      <Field label="Farbe">
        <div className="swatches">
          {PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              className={cx('swatch', c === color && 'is-active')}
              style={{ background: c }}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
      </Field>
      <div className="field">
        <span className="field-label">Module</span>
        {(modules.data ?? []).map((m) => (
          <Check
            key={m.id}
            checked={selected.includes(m.id)}
            onChange={(v) => setChosen(v ? [...selected, m.id] : selected.filter((x) => x !== m.id))}
          >
            <b>{m.name}</b> <span className="muted small">– {m.description}</span>
          </Check>
        ))}
      </div>
      <ErrorNote error={create.error} />
      <div className="row">
        <Button variant="primary" busy={create.busy} disabled={!name.trim()} onClick={() => create.run()}>
          Anlegen
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </Modal>
  );
}
