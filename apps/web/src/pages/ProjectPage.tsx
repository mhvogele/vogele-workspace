import { useMemo, useRef } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Level, Project } from '@vw/sdk/shared';
import type { GuestTools, ModuleViewProps, PresenceViewer } from '@vw/sdk/web';
import type { PublicGuest } from '@vw/sdk/shared';
import { ErrorNote, Spinner, Tabs, useLoad, ViewActive } from '@vw/ui';
import { api, client } from '../api';
import { moduleIndex, useWebModule } from '../modules';
import { useSession } from '../session';
import { ProjectSettings } from './ProjectSettings';
import { Assistant } from './Assistant';

/** Projekt mit den Rechten der angemeldeten Person je Modul. */
export interface ProjectData {
  project: Project;
  levels: Record<string, Level>;
  canManage: boolean;
  aiEnabled: boolean;
  aiAvailable: boolean;
}

/** Projektseite mit Modul-Reitern; Module bleiben beim Wechseln geladen. */
export function ProjectPage() {
  const { slug = '', '*': rest = '' } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const { principal, toast } = useSession();
  const data = useLoad(() => api.get<ProjectData>(`/api/projects/${slug}`), [slug]);
  const [section, ...sub] = rest.split('/');
  const subpath = sub.join('/');
  // Besuchte Module bleiben im Hintergrund offen (mit ihrem letzten Unterpfad): Tab-Wechsel ohne Neuaufbau
  const kept = useRef<{ project: string; views: Map<string, string> }>({ project: '', views: new Map() });
  if (kept.current.project !== slug) kept.current = { project: slug, views: new Map() };

  const tabs = useMemo(() => {
    if (!data.data) return [];
    // Reihenfolge wie in apps/web/src/modules.ts
    const t = moduleIndex.filter((m) => data.data!.project.modules.includes(m.id)).map((m) => ({ id: m.id, label: m.name }));
    if (data.data.canManage) t.push({ id: 'einstellungen', label: 'Einstellungen' });
    return t;
  }, [data.data]);

  if (data.loading && !data.data) return <Spinner />;
  if (data.error) return <ErrorNote error={data.error} />;
  const d = data.data!;
  const p = d.project;
  if (slug !== p.slug) return <Navigate to={`/p/${p.slug}/${rest}`} replace />;
  if (!section && tabs[0]) return <Navigate to={`/p/${p.slug}/${tabs[0].id}`} replace />;

  const go = (id: string) => nav(`/p/${p.slug}/${id}`);
  const mod = moduleIndex.find((m) => m.id === section);
  const guests: GuestTools | undefined = d.canManage
    ? {
        list: () => api.get<PublicGuest[]>(`/api/projects/${p.id}/guests`),
        create: (input) => api.post(`/api/projects/${p.id}/guests`, input),
        setPermissions: async (id, perms) => {
          const g = (await api.get<PublicGuest[]>(`/api/projects/${p.id}/guests`)).find((x) => x.id === id);
          return api.patch<PublicGuest>(`/api/projects/${p.id}/guests/${id}`, { permissions: { ...(g?.permissions ?? {}), ...perms } });
        },
        renewLink: async (id) => (await api.post<{ link: string }>(`/api/projects/${p.id}/guests/${id}/link`)).link,
        deepLink: (link, target) => `${link}?ziel=${encodeURIComponent(target)}`
      }
    : undefined;
  return (
    <div className="stack project-page">
      <div className="project-head">
        <div>
          <p className="label">
            <span className="project-dot" style={{ background: p.color }} />
            {p.client || 'Projekt'}
            {p.archived && ' · archiviert'}
          </p>
          <h1>{p.name}</h1>
        </div>
        {tabs.length > 0 && <Tabs value={section} onChange={go} items={tabs} />}
      </div>
      {section === 'einstellungen' && d.canManage ? (
        <ProjectSettings data={d} onChange={data.reload} />
      ) : mod && d.levels[section] && d.levels[section] !== 'none' ? (
        <>
          {[...(kept.current.views.set(mod.id, subpath), kept.current.views)]
            .filter(([id]) => d.levels[id] && d.levels[id] !== 'none')
            .map(([id, sp]) => {
              const active = id === mod.id;
              return (
                <div key={`${p.id}-${id}`} hidden={!active} className="module-view">
                  <ViewActive.Provider value={active}>
                    <LazyModuleView
                      id={id}
                      project={p}
                      principal={principal!}
                      level={d.levels[id]}
                      api={client(`/api/p/${p.id}/m/${id}`)}
                      subpath={active ? subpath : sp}
                      navigate={(s) => nav(`/p/${p.slug}/${id}${s ? `/${s}` : ''}`)}
                      aiEnabled={d.aiEnabled}
                      toast={toast}
                      guests={guests}
                      presence={(resource, o = {}) =>
                        api
                          .post<{ viewers: PresenceViewer[] }>(`/api/projects/${p.id}/presence`, {
                            resource: `${id}:${resource}`,
                            editing: !!o.editing,
                            leave: !!o.leave
                          })
                          .then((r) => r.viewers)
                      }
                    />
                  </ViewActive.Provider>
                </div>
              );
            })}
        </>
      ) : tabs.length === 0 ? (
        <p className="muted">In diesem Projekt ist noch nichts für Sie freigegeben.</p>
      ) : (
        <Navigate to={`/p/${p.slug}`} replace state={{ from: loc.pathname }} />
      )}
      {principal?.kind === 'user' && d.aiEnabled && <Assistant projectId={p.id} />}
    </div>
  );
}

/** Lädt die Oberfläche eines Moduls bei Bedarf und zeigt sie dann an. */
function LazyModuleView({ id, ...props }: ModuleViewProps & { id: string }) {
  const mod = useWebModule(id);
  if (mod === undefined) return <Spinner />;
  if (mod === null) return <p className="muted">Dieses Modul konnte nicht geladen werden. Bitte die Seite neu laden.</p>;
  return <mod.View {...props} />;
}
