import { matchPath, useParams } from 'react-router-dom';
import { Empty, Spinner } from '@vw/ui';
import { client } from '../api';
import { useWebModule } from '../modules';

/** Öffentliche Seiten der Module (ohne Anmeldung), z. B. /o/questionnaires/f/<token> */
export function PublicPage() {
  const { moduleId = '', '*': rest = '' } = useParams();
  const mod = useWebModule(moduleId);
  if (mod === undefined) return <Spinner />;
  for (const page of mod?.publicPages ?? []) {
    const m = matchPath({ path: `/${page.path}`, end: true }, `/${rest}`);
    if (m) {
      const api = client(`/api/public/m/${moduleId}`);
      if (page.bare)
        return (
          <div className="public-bare">
            <page.View api={api} params={m.params as Record<string, string>} />
          </div>
        );
      return (
        <div className="auth" style={{ placeItems: 'start center', paddingTop: '6vh' }}>
          <div style={{ width: 'min(760px, 100%)' }}>
            <div className="auth-brand">
              <img src="/vogele-v.svg" alt="" width={24} height={24} />
              <span>
                <b>VOGELE</b>
              </span>
            </div>
            <page.View api={api} params={m.params as Record<string, string>} />
          </div>
        </div>
      );
    }
  }
  return (
    <div className="auth">
      <Empty title="Seite nicht gefunden" />
    </div>
  );
}
