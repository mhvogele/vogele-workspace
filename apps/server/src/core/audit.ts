/**
 * Projektprotokoll: wer hat wann was getan. Einträge werden nie geändert.
 * Personenbezogene Daten: Name und IP. Löschung mit dem Projekt (siehe docs/DATENSCHUTZ.md).
 */
import type { Principal } from '@vw/sdk/server';
import { all, run, type Db } from '../db';

/** Ein Eintrag im Prüfprotokoll. */
export interface AuditEntry {
  id: number;
  projectId: string | null;
  at: string;
  actorKind: string | null;
  actorId: string | null;
  actorName: string | null;
  moduleId: string | null;
  action: string;
  detail: Record<string, unknown>;
  ip: string | null;
}

/** Schreibt und liest das Prüfprotokoll (wer hat wann was getan). */
export class Audit {
  constructor(private db: Db) {}
  write(e: {
    projectId: string | null;
    principal: Principal | null;
    moduleId?: string | null;
    action: string;
    detail?: Record<string, unknown>;
    ip?: string;
  }) {
    run(
      this.db,
      `INSERT INTO audit (project_id, at, actor_kind, actor_id, actor_name, module_id, action, detail, ip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      e.projectId,
      new Date().toISOString(),
      e.principal?.kind ?? null,
      e.principal?.id ?? null,
      e.principal ? e.principal.name || e.principal.email : null,
      e.moduleId ?? null,
      e.action,
      JSON.stringify(e.detail ?? {}),
      e.ip ?? null
    );
  }
  list(projectId: string | null, limit = 200, before?: number): AuditEntry[] {
    const rows =
      projectId === null
        ? all(this.db, `SELECT * FROM audit WHERE (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?`, before ?? null, before ?? null, limit)
        : all(
            this.db,
            `SELECT * FROM audit WHERE project_id = ? AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?`,
            projectId,
            before ?? null,
            before ?? null,
            limit
          );
    return rows.map((r: any) => ({
      id: r.id,
      projectId: r.project_id,
      at: r.at,
      actorKind: r.actor_kind,
      actorId: r.actor_id,
      actorName: r.actor_name,
      moduleId: r.module_id,
      action: r.action,
      detail: JSON.parse(r.detail || '{}'),
      ip: r.ip
    }));
  }
}
