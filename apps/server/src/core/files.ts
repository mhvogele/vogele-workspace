/**
 * Dateiablage: Metadaten in der Tabelle `files`, Inhalt auf der Platte unter
 * DATA_DIR/files/<projekt>/<datei-id>. Jede Datei gehört genau einem Projekt und Modul.
 * Ausgeliefert wird nur über /api/files/:id nach Rechteprüfung (oder über das Modul).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { newId, type FileInfo } from '@vw/sdk/shared';
import type { FileService } from '@vw/sdk/server';
import { all, get, run, type Db } from '../db';
import { sha256 } from './security';

/** Zeile der Tabelle `files` (hochgeladene Dateien). */
export interface FileRow {
  id: string;
  project_id: string;
  module_id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  created_by: string;
  created_at: string;
}

/** Wandelt eine Datei-Zeile in die Form, die Module und Oberfläche sehen. */
export const toFileInfo = (r: FileRow): FileInfo => ({
  id: r.id,
  name: r.name,
  mime: r.mime,
  size: r.size,
  sha256: r.sha256,
  createdAt: r.created_at,
  url: `/api/files/${r.id}`
});

/** Dateiname ohne Pfadanteile und Steuerzeichen. */
export const cleanName = (n: string) =>
  path
    .basename(n || 'datei')
    .replace(/[\u0000-\u001f"\\/]/g, '_')
    .slice(0, 180) || 'datei';

/** Speichert Dateien je Projekt unter zufälligen Kennungen auf der Platte und führt Buch in der Datenbank. */
export class FileStore {
  constructor(
    private db: Db,
    private dataDir: string
  ) {}
  private pathOf(projectId: string, id: string) {
    return path.join(this.dataDir, 'files', projectId, id);
  }
  row(id: string): FileRow | undefined {
    return get<FileRow>(this.db, 'SELECT * FROM files WHERE id = ?', id);
  }
  save(moduleId: string, input: { projectId: string; name: string; mime: string; data: Buffer | Uint8Array; createdBy: string }): FileInfo {
    const id = newId(16);
    const data = Buffer.from(input.data);
    const file = this.pathOf(input.projectId, id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
    const r: FileRow = {
      id,
      project_id: input.projectId,
      module_id: moduleId,
      name: cleanName(input.name),
      mime: input.mime || 'application/octet-stream',
      size: data.length,
      sha256: sha256(data),
      created_by: input.createdBy,
      created_at: new Date().toISOString()
    };
    run(
      this.db,
      `INSERT INTO files (id, project_id, module_id, name, mime, size, sha256, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id,
      r.project_id,
      r.module_id,
      r.name,
      r.mime,
      r.size,
      r.sha256,
      r.created_by,
      r.created_at
    );
    return toFileInfo(r);
  }
  read(id: string): Buffer {
    const r = this.row(id);
    if (!r) throw new Error('Datei nicht gefunden');
    return readFileSync(this.pathOf(r.project_id, r.id));
  }
  remove(id: string) {
    const r = this.row(id);
    if (!r) return;
    rmSync(this.pathOf(r.project_id, r.id), { force: true });
    run(this.db, 'DELETE FROM files WHERE id = ?', id);
  }
  removeProject(projectId: string) {
    rmSync(path.join(this.dataDir, 'files', projectId), { recursive: true, force: true });
    run(this.db, 'DELETE FROM files WHERE project_id = ?', projectId);
  }
  usage(projectId: string): { count: number; bytes: number } {
    const r = get<{ c: number; b: number }>(
      this.db,
      'SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM files WHERE project_id = ?',
      projectId
    );
    return { count: r?.c ?? 0, bytes: r?.b ?? 0 };
  }
  exists(id: string) {
    const r = this.row(id);
    return !!r && existsSync(this.pathOf(r.project_id, r.id));
  }
  listProject(projectId: string): FileRow[] {
    return all<FileRow>(this.db, 'SELECT * FROM files WHERE project_id = ? ORDER BY created_at', projectId);
  }

  /** Sicht eines Moduls: nur eigene Dateien. */
  forModule(moduleId: string): FileService {
    const own = (id: string) => {
      const r = this.row(id);
      return r && r.module_id === moduleId ? r : undefined;
    };
    return {
      save: (input) => this.save(moduleId, input),
      info: (id) => {
        const r = own(id);
        return r ? toFileInfo(r) : null;
      },
      projectOf: (id) => own(id)?.project_id ?? null,
      read: (id) => {
        if (!own(id)) throw new Error('Datei gehört nicht zu diesem Modul');
        return this.read(id);
      },
      remove: (id) => {
        if (own(id)) this.remove(id);
      }
    };
  }
}
