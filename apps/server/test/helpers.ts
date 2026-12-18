/**
 * Test-Hilfen: frische App mit eigener Datenbank im Temp-Ordner, Konten und Anfragen.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerModule } from '@vw/sdk/server';
import { newId } from '@vw/sdk/shared';
import { loadConfig, type Config } from '../src/config';
import { buildApp } from '../src/app';
import { run } from '../src/db';
import { hashPassword } from '../src/core/security';
import type { ClientFactory } from '../src/core/ai';
import type { MailTransport } from '../src/core/mail';

export const PW = 'geheim-genug-123';

export async function testApp(
  modules: ServerModule[] = [],
  opts: { aiFactory?: ClientFactory; config?: Partial<Config>; mailTransport?: MailTransport } = {}
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'vw-test-'));
  const config = loadConfig(
    {},
    { dataDir: dir, webDir: null, testing: true, publicUrl: 'https://ws.test', adminEmail: '', ...opts.config }
  );
  const { app, core } = await buildApp(config, modules, { aiFactory: opts.aiFactory, mailTransport: opts.mailTransport });

  const user = (email: string, role: 'admin' | 'member' = 'member', name = email.split('@')[0]) => {
    const id = newId();
    run(
      core.db,
      'INSERT INTO users (id, email, name, role, password_hash, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      id,
      email,
      name,
      role,
      hashPassword(PW),
      new Date().toISOString()
    );
    return id;
  };

  /** Meldet an und gibt eine Anfrage-Funktion mit Cookie zurück. */
  const login = async (email: string, password = PW) => {
    const res = await app.inject({ method: 'POST', url: '/api/login', headers: { 'x-vw': '1' }, payload: { email, password } });
    if (res.statusCode !== 200) throw new Error(`Login fehlgeschlagen: ${res.body}`);
    return client(cookieOf(res));
  };

  const client = (cookie = '') => {
    const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
      const res = await app.inject({
        method: method as any,
        url,
        payload: payload as any,
        headers: { 'x-vw': '1', ...(cookie ? { cookie } : {}), ...headers }
      });
      let json: any = undefined;
      try {
        json = res.json();
      } catch {
        /* kein JSON */
      }
      return { status: res.statusCode, json, body: res.body, headers: res.headers, raw: res.rawPayload };
    };
    return {
      cookie,
      get: (u: string) => call('GET', u),
      post: (u: string, b?: unknown) => call('POST', u, b ?? {}),
      put: (u: string, b?: unknown) => call('PUT', u, b ?? {}),
      patch: (u: string, b?: unknown) => call('PATCH', u, b ?? {}),
      del: (u: string) => call('DELETE', u),
      raw: call,
      /** Multipart-Upload */
      upload: async (
        u: string,
        files: { field?: string; name: string; mime: string; data: Buffer }[],
        fields: Record<string, string> = {}
      ) => {
        const boundary = '----vwtest' + newId();
        const parts: Buffer[] = [];
        for (const [k, v] of Object.entries(fields))
          parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
        for (const f of files) {
          parts.push(
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="${f.field ?? 'file'}"; filename="${f.name}"\r\nContent-Type: ${f.mime}\r\n\r\n`
            )
          );
          parts.push(f.data, Buffer.from('\r\n'));
        }
        parts.push(Buffer.from(`--${boundary}--\r\n`));
        return call('POST', u, Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${boundary}` });
      }
    };
  };

  /** Kundenzugang anlegen und damit anmelden */
  const guest = async (
    owner: Awaited<ReturnType<typeof login>>,
    projectId: string,
    permissions: Record<string, string>,
    extra: Record<string, unknown> = {}
  ) => {
    const r = await owner.post(`/api/projects/${projectId}/guests`, { label: 'Kunde', name: 'Erika Muster', permissions, ...extra });
    if (r.status !== 200) throw new Error(r.body);
    const token = r.json.link.split('/g/')[1];
    const enter = await app.inject({
      method: 'POST',
      url: `/api/guest/${token}`,
      headers: { 'x-vw': '1' },
      payload: extra.password ? { password: extra.password } : {}
    });
    if (enter.statusCode !== 200) throw new Error(enter.body);
    return { c: client(cookieOf(enter)), token, id: r.json.guest.id as string };
  };

  const cleanup = async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  };

  return { app, core, config, dir, user, login, client, guest, cleanup };
}

export function cookieOf(res: { headers: Record<string, any> }): string {
  const set = res.headers['set-cookie'];
  const list = Array.isArray(set) ? set : set ? [set] : [];
  return list.map((c: string) => c.split(';')[0]).join('; ');
}

/** Projekt mit Modulen anlegen */
export async function project(c: { post: (u: string, b?: unknown) => Promise<any> }, modules: string[], name = 'Testprojekt') {
  const r = await c.post('/api/projects', { name, client: 'Kunde GmbH', modules });
  if (r.status !== 200) throw new Error(r.body);
  return r.json as { id: string; slug: string };
}
