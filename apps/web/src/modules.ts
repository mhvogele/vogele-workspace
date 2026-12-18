/**
 * Liste der installierten Module (Oberflächen-Teil).
 * Gegenstück zu apps/server/src/modules.ts – beide Listen müssen übereinstimmen.
 *
 * Die Oberflächen werden erst geladen, wenn sie gebraucht werden (eigene Dateien im Build).
 * Kennung und Name stehen deshalb hier noch einmal, damit die Reiter sofort erscheinen.
 * Ein Test prüft, dass sie zu den Modulen passen.
 */
import { useEffect, useState } from 'react';
import type { WebModule } from '@vw/sdk/web';

/** Eintrag im Modulverzeichnis: Kennung, Reiter-Name und Lader für die Oberfläche. */
export interface ModuleEntry {
  id: string;
  name: string;
  load: () => Promise<{ default: WebModule }>;
}

/** Alle Modul-Oberflächen in Reiter-Reihenfolge. Neues Modul: hier eintragen. */
export const moduleIndex: ModuleEntry[] = [
  { id: 'website', name: 'Website', load: () => import('@vw/module-website/web') },
  { id: 'notes', name: 'Notizen', load: () => import('@vw/module-notes/web') },
  { id: 'questionnaires', name: 'Fragebögen', load: () => import('@vw/module-questionnaires/web') },
  { id: 'approvals', name: 'Freigaben', load: () => import('@vw/module-approvals/web') },
  { id: 'vspace', name: 'V-SPACE', load: () => import('@vw/module-vspace/web') }
];

const loaded = new Map<string, WebModule>();
const pending = new Map<string, Promise<WebModule>>();

/** Lädt eine Modul-Oberfläche (einmal, danach aus dem Zwischenspeicher). */
export function loadWebModule(id: string): Promise<WebModule> | null {
  const entry = moduleIndex.find((m) => m.id === id);
  if (!entry) return null;
  let p = pending.get(id);
  if (!p) {
    p = entry.load().then((m) => {
      loaded.set(id, m.default);
      return m.default;
    });
    // Bei einem Ladefehler (z. B. neue Version eingespielt) beim nächsten Mal neu versuchen
    p.catch(() => pending.delete(id));
    pending.set(id, p);
  }
  return p;
}

/**
 * Modul-Oberfläche als Hook: `undefined` solange sie lädt, `null` wenn es das Modul nicht gibt
 * oder es nicht geladen werden konnte.
 */
export function useWebModule(id: string): WebModule | null | undefined {
  const [mod, setMod] = useState<WebModule | null | undefined>(
    () => loaded.get(id) ?? (moduleIndex.some((m) => m.id === id) ? undefined : null)
  );
  useEffect(() => {
    if (loaded.has(id)) {
      setMod(loaded.get(id));
      return;
    }
    const p = loadWebModule(id);
    if (!p) {
      setMod(null);
      return;
    }
    let alive = true;
    setMod(undefined);
    p.then((m) => alive && setMod(m)).catch(() => alive && setMod(null));
    return () => {
      alive = false;
    };
  }, [id]);
  return mod;
}
