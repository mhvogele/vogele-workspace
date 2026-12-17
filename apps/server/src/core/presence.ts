/**
 * Anwesenheit: wer hat gerade welchen Datensatz offen? Nur im Speicher, Einträge verfallen
 * nach PRESENCE_TTL_MS ohne Lebenszeichen. Reicht für eine Instanz.
 */
import type { Principal } from '@vw/sdk/shared';

export const PRESENCE_TTL_MS = 45_000;

export interface Viewer { key: string; name: string; kind: 'user' | 'guest'; editing: boolean; since: string }

export class Presence {
  /** projectId → resource → principalKey → Eintrag */
  private map = new Map<string, Map<string, Map<string, Viewer & { seen: number }>>>();

  beat(projectId: string, resource: string, p: Principal, editing: boolean, now = Date.now()): Viewer[] {
    const key = `${p.kind}:${p.id}`;
    const byRes = this.map.get(projectId) ?? new Map();
    this.map.set(projectId, byRes);
    const viewers = byRes.get(resource) ?? new Map();
    byRes.set(resource, viewers);
    const prev = viewers.get(key);
    viewers.set(key, {
      key, name: p.kind === 'user' ? (p.name || p.email) : (p.name || 'Kunde'), kind: p.kind, editing,
      since: prev?.since ?? new Date(now).toISOString(), seen: now
    });
    return this.others(projectId, resource, key, now);
  }

  leave(projectId: string, resource: string, p: Principal) {
    this.map.get(projectId)?.get(resource)?.delete(`${p.kind}:${p.id}`);
  }

  others(projectId: string, resource: string, exceptKey: string, now = Date.now()): Viewer[] {
    const viewers = this.map.get(projectId)?.get(resource);
    if (!viewers) return [];
    const out: Viewer[] = [];
    for (const [k, v] of viewers) {
      if (now - v.seen > PRESENCE_TTL_MS) { viewers.delete(k); continue; }
      if (k !== exceptKey) out.push({ key: v.key, name: v.name, kind: v.kind, editing: v.editing, since: v.since });
    }
    return out;
  }
}
