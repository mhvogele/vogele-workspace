import { useMemo } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Level, Project } from '@vw/sdk/shared';
import type { GuestTools, PresenceViewer } from '@vw/sdk/web';
import type { PublicGuest } from '@vw/sdk/shared';
import { ErrorNote, Spinner, Tabs, useLoad } from '@vw/ui';
import { api, client } from '../api';
import { webModule, webModules } from '../modules';
import { useSession } from '../session';
import { ProjectSettings } from './ProjectSettings';
import { Assistant } from './Assistant';

export interface ProjectData { project: Project; levels: Record<string, Level>; canManage: boolean; aiEnabled: boolean; aiAvailable: boolean }

export function ProjectPage() {
  const { slug = '', '*': rest = '' } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const { principal, toast } = useSession();
  const data = useLoad(() => api.get<ProjectData>(`/api/projects/${slug}`), [slug]);
  const [section, ...sub] = rest.split('/');
  const subpath = sub.join('/');

  const tabs = useMemo(() => {
    if (!data.data) return [];
    // Reihenfolge wie in apps/web/src/modules.ts
    const t = webModules.filter((m) => data.data!.project.modules.includes(m.id)).map((m) => ({ id: m.id, label: m.name }));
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
  const mod = webModule(section);
  const guests: GuestTools | undefined = d.canManage ? {
    list: () => api.get<PublicGuest[]>(`/api/projects/${p.id}/guests`),
    create: (input) => api.post(`/api/projects/${p.id}/guests`, input),
    setPermissions: async (id, perms) => {
      const g = (await api.get<PublicGuest[]>(`/api/projects/${p.id}/guests`)).find((x) => x.id === id);
      return api.patch<PublicGuest>(`/api/projects/${p.id}/guests/${id}`, { permissions: { ...(g?.permissions ?? {}), ...perms } });
    },
    renewLink: async (id) => (await api.post<{ link: string }>(`/api/projects/${p.id}/guests/${id}/link`)).link,
    deepLink: (link, target) => `${link}?ziel=${encodeURIComponent(target)}`
  } : undefined;
  return (
    <div className="stack project-page">
      <div className="project-head">
        <div>
          <p className="label"><span className="project-dot" style={{ background: p.color }} />{p.client || 'Projekt'}{p.archived && ' · archiviert'}</p>
          <h1>{p.name}</h1>
        </div>
        {tabs.length > 0 && <Tabs value={section} onChange={go} items={tabs} />}
      </div>
      {section === 'einstellungen' && d.canManage ? (
        <ProjectSettings data={d} onChange={data.reload} />
      ) : mod && d.levels[section] && d.levels[section] !== 'none' ? (
        <mod.View
          key={`${p.id}-${mod.id}`}
          project={p}
          principal={principal!}
          level={d.levels[section]}
          api={client(`/api/p/${p.id}/m/${mod.id}`)}
          subpath={subpath}
          navigate={(s) => nav(`/p/${p.slug}/${mod.id}${s ? `/${s}` : ''}`)}
          aiEnabled={d.aiEnabled}
          toast={toast}
          guests={guests}
          presence={(resource, o = {}) => api.post<{ viewers: PresenceViewer[] }>(`/api/projects/${p.id}/presence`, { resource: `${mod.id}:${resource}`, editing: !!o.editing, leave: !!o.leave }).then((r) => r.viewers)}
        />
      ) : tabs.length === 0 ? (
        <p className="muted">In diesem Projekt ist noch nichts für Sie freigegeben.</p>
      ) : (
        <Navigate to={`/p/${p.slug}`} replace state={{ from: loc.pathname }} />
      )}
      {principal?.kind === 'user' && d.aiEnabled && <Assistant projectId={p.id} />}
    </div>
  );
}
