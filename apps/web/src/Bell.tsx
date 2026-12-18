/**
 * Glocke oben rechts: neue Ereignisse aus den Projekten (Freigaben, Antworten, Änderungen
 * von Kunden). Fragt alle 30 Sekunden und beim Zurückkehren ins Fenster nach.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtDate } from '@vw/ui';
import { api } from './api';

interface Item {
  id: string;
  projectName: string;
  type: string;
  title: string;
  body: string;
  link: string;
  count: number;
  createdAt: string;
  read: boolean;
}
interface List {
  unread: number;
  items: Item[];
}

/** Glocke im Kopf: ungelesene Benachrichtigungen, Liste, „alles gelesen“. */
export function Bell() {
  const [data, setData] = useState<List>({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const nav = useNavigate();

  const load = useCallback(async () => {
    try {
      setData(await api.get<List>('/api/notifications?limit=30'));
    } catch {
      /* still weiter versuchen */
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const openItem = async (n: Item) => {
    setOpen(false);
    if (!n.read) {
      setData((d) => ({ unread: Math.max(0, d.unread - 1), items: d.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)) }));
      void api.post('/api/notifications/read', { ids: [n.id] });
    }
    nav(n.link);
  };
  const readAll = async () => {
    setData((d) => ({ unread: 0, items: d.items.map((x) => ({ ...x, read: true })) }));
    await api.post('/api/notifications/read', { all: true });
  };

  return (
    <div className="bell" ref={box}>
      <button
        type="button"
        className="bell-btn"
        aria-label={data.unread ? `Benachrichtigungen, ${data.unread} neu` : 'Benachrichtigungen'}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open) void load();
        }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M12 3a6 6 0 0 0-6 6v3.6L4.3 15.4A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.6L18 12.6V9a6 6 0 0 0-6-6Zm0 19a2.6 2.6 0 0 0 2.5-2h-5A2.6 2.6 0 0 0 12 22Z"
            fill="currentColor"
          />
        </svg>
        {data.unread > 0 && <span className="bell-badge">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Benachrichtigungen">
          <div className="bell-head">
            <b>Benachrichtigungen</b>
            <div className="row">
              {data.unread > 0 && (
                <button type="button" className="linkish" onClick={readAll}>
                  Alle gelesen
                </button>
              )}
              <Link to="/konto#benachrichtigungen" className="linkish" onClick={() => setOpen(false)}>
                Einstellungen
              </Link>
            </div>
          </div>
          {data.items.length === 0 ? (
            <p className="muted small bell-empty">Noch nichts Neues.</p>
          ) : (
            <ul className="bell-list">
              {data.items.map((n) => (
                <li key={n.id}>
                  <button type="button" className={n.read ? 'bell-item' : 'bell-item unread'} onClick={() => openItem(n)}>
                    <span className="bell-meta">
                      {n.projectName} · {fmtDate(n.createdAt)}
                      {n.count > 1 && ` · ${n.count}×`}
                    </span>
                    <span className="bell-title">{n.title}</span>
                    {n.body && <span className="bell-body">{n.body}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
