/** Wer ist angemeldet? Wird beim Start einmal geladen und nach Login/Logout neu. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { PortalClient, Principal } from '@vw/sdk/shared';
import { api } from './api';

interface Session {
  principal: Principal | null;
  /** Angemeldet im Kundenportal (unabhängig vom geöffneten Projekt) */
  client: PortalClient | null;
  version: string;
  aiAvailable: boolean;
  ready: boolean;
  refresh(): Promise<void>;
  toast(msg: string): void;
}

const Ctx = createContext<Session | null>(null);

/** Lädt die Sitzung (/api/me) und stellt sie allen Seiten bereit. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState({
    principal: null as Principal | null,
    client: null as PortalClient | null,
    version: '',
    aiAvailable: false,
    ready: false
  });
  const [toastMsg, setToast] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const me = await api.get<{ principal: Principal | null; client: PortalClient | null; version: string; aiAvailable: boolean }>(
        '/api/me'
      );
      setState({ ...me, ready: true });
    } catch {
      setState((s) => ({ ...s, ready: true }));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const toast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((m) => (m === msg ? null : m)), 2600);
  }, []);
  return (
    <Ctx.Provider value={{ ...state, refresh, toast }}>
      {children}
      {toastMsg && (
        <div className="toast" role="status">
          {toastMsg}
        </div>
      )}
    </Ctx.Provider>
  );
}

/** Aktuelle Sitzung: angemeldetes Konto, Kundenzugang oder Portal-Konto. */
export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider fehlt');
  return s;
}
