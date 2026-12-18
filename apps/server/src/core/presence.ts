/**
 * Anwesenheit: wer hat gerade welchen Datensatz offen? Nur im Speicher, Einträge verfallen
 * nach PRESENCE_TTL_MS ohne Lebenszeichen. Reicht für eine Instanz.
 */
import type { Principal } from '@vw/sdk/shared';

/** Ohne neues Lebenszeichen verschwindet eine Person nach dieser Zeit aus der Anzeige. */
export const PRESENCE_TTL_MS = 45_000;
/** So viele Datensätze darf eine Person gleichzeitig „offen“ haben; ältere fallen heraus. */
export const PRESENCE_MAX_PER_PERSON = 20;

/** Eine Person, die gerade etwas ansieht oder bearbeitet. */
export interface Viewer {
  key: string;
  name: string;
  kind: 'user' | 'guest';
  editing: boolean;
  since: string;
}

/** Merkt sich im Speicher, wer gerade was ansieht („wer bearbeitet gerade“). */
export class Presence {
  /** projectId → resource → principalKey → Eintrag */
  private map = new Map<string, Map<string, Map<string, Viewer & { seen: number }>>>();
  /** principalKey → zuletzt benutzte „projectId\u0000resource“ (älteste zuerst) */
  private byPerson = new Map<string, string[]>();
  private lastSweep = 0;

  beat(projectId: string, resource: string, p: Principal, editing: boolean, now = Date.now()): Viewer[] {
    const key = `${p.kind}:${p.id}`;
    this.sweep(now);
    const slot = `${projectId}\u0000${resource}`;
    const mine = (this.byPerson.get(key) ?? []).filter((x) => x !== slot);
    mine.push(slot);
    while (mine.length > PRESENCE_MAX_PER_PERSON) {
      const [pid, res] = mine.shift()!.split('\u0000');
      this.drop(pid, res, key);
    }
    this.byPerson.set(key, mine);
    const byRes = this.map.get(projectId) ?? new Map();
    this.map.set(projectId, byRes);
    const viewers = byRes.get(resource) ?? new Map();
    byRes.set(resource, viewers);
    const prev = viewers.get(key);
    viewers.set(key, {
      key,
      name: p.kind === 'user' ? p.name || p.email : p.name || 'Kunde',
      kind: p.kind,
      editing,
      since: prev?.since ?? new Date(now).toISOString(),
      seen: now
    });
    return this.others(projectId, resource, key, now);
  }

  leave(projectId: string, resource: string, p: Principal) {
    const key = `${p.kind}:${p.id}`;
    this.drop(projectId, resource, key);
    const mine = this.byPerson.get(key)?.filter((x) => x !== `${projectId}\u0000${resource}`);
    if (mine?.length) this.byPerson.set(key, mine);
    else this.byPerson.delete(key);
  }

  private drop(projectId: string, resource: string, key: string) {
    const byRes = this.map.get(projectId);
    const viewers = byRes?.get(resource);
    if (!byRes || !viewers) return;
    viewers.delete(key);
    if (!viewers.size) byRes.delete(resource);
    if (!byRes.size) this.map.delete(projectId);
  }

  /** Abgelaufene Einträge und leere Hüllen entfernen (höchstens alle 30 Sekunden) */
  sweep(now = Date.now(), force = false) {
    if (!force && now - this.lastSweep < 30_000) return;
    this.lastSweep = now;
    for (const [pid, byRes] of this.map) {
      for (const [res, viewers] of byRes) {
        for (const [k, v] of viewers) if (now - v.seen > PRESENCE_TTL_MS) viewers.delete(k);
        if (!viewers.size) byRes.delete(res);
      }
      if (!byRes.size) this.map.delete(pid);
    }
    for (const [k, slots] of this.byPerson) {
      const live = slots.filter((slot) => {
        const [pid, res] = slot.split('\u0000');
        return this.map.get(pid)?.get(res)?.has(k);
      });
      if (live.length) this.byPerson.set(k, live);
      else this.byPerson.delete(k);
    }
  }

  /** Für Tests und Überwachung: Zahl der gemerkten Datensätze */
  get size() {
    let n = 0;
    for (const byRes of this.map.values()) n += byRes.size;
    return n;
  }

  others(projectId: string, resource: string, exceptKey: string, now = Date.now()): Viewer[] {
    const viewers = this.map.get(projectId)?.get(resource);
    if (!viewers) return [];
    const out: Viewer[] = [];
    for (const [k, v] of viewers) {
      if (now - v.seen > PRESENCE_TTL_MS) {
        viewers.delete(k);
        continue;
      }
      if (k !== exceptKey) out.push({ key: v.key, name: v.name, kind: v.kind, editing: v.editing, since: v.since });
    }
    return out;
  }
}
