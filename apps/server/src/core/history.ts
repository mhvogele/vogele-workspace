/**
 * Verlauf: speichert Fassungen von Modul-Datensätzen in der Kern-Tabelle `revisions`.
 * Module greifen nur über `ctx.history` zu und sehen nur ihre eigenen Einträge.
 */
import { HISTORY_LIMIT, type HistoryService, type Revision } from '@vw/sdk/server';
import { newId } from '@vw/sdk/shared';
import { all, get, run, type Db } from '../db';

interface RevRow {
  id: string;
  entity_id: string;
  data: string;
  by_name: string;
  note: string;
  created_at: string;
}

/** Verlauf (gespeicherte Fassungen) für ein Modul: aufzeichnen, auflisten, einzeln laden. */
export function historyFor(db: Db, moduleId: string): HistoryService {
  return {
    record({ projectId, kind, entityId, data, byName, note = '' }) {
      run(
        db,
        `INSERT INTO revisions (id, project_id, module_id, kind, entity_id, data, by_name, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newId(),
        projectId,
        moduleId,
        kind,
        entityId,
        JSON.stringify(data),
        byName.slice(0, 200),
        note.slice(0, 300),
        new Date().toISOString()
      );
      // Ältere Fassungen über dem Limit entfernen
      run(
        db,
        `DELETE FROM revisions WHERE module_id = ? AND project_id = ? AND kind = ? AND entity_id = ? AND id NOT IN (
        SELECT id FROM revisions WHERE module_id = ? AND project_id = ? AND kind = ? AND entity_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
        moduleId,
        projectId,
        kind,
        entityId,
        moduleId,
        projectId,
        kind,
        entityId,
        HISTORY_LIMIT
      );
    },
    list(projectId, kind, entityId) {
      return all<RevRow>(
        db,
        `SELECT id, entity_id, by_name, note, created_at FROM revisions
        WHERE module_id = ? AND project_id = ? AND kind = ? AND entity_id = ? ORDER BY created_at DESC, rowid DESC`,
        moduleId,
        projectId,
        kind,
        entityId
      ).map((r) => ({ id: r.id, entityId: r.entity_id, byName: r.by_name, note: r.note, createdAt: r.created_at }));
    },
    get<T>(projectId: string, kind: string, entityId: string, revisionId: string): Revision<T> | undefined {
      const r = get<RevRow>(
        db,
        'SELECT * FROM revisions WHERE id = ? AND module_id = ? AND project_id = ? AND kind = ? AND entity_id = ?',
        revisionId,
        moduleId,
        projectId,
        kind,
        entityId
      );
      return r
        ? { id: r.id, entityId: r.entity_id, data: JSON.parse(r.data) as T, byName: r.by_name, note: r.note, createdAt: r.created_at }
        : undefined;
    },
    drop(projectId, kind, entityId) {
      run(
        db,
        'DELETE FROM revisions WHERE module_id = ? AND project_id = ? AND kind = ? AND entity_id = ?',
        moduleId,
        projectId,
        kind,
        entityId
      );
    }
  };
}
