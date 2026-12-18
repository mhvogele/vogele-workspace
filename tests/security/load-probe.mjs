// Last- und Speichertest gegen eine LOKAL gestartete Instanz (nie gegen Produktion).
// Start: npm run build && node tests/security/load-probe.mjs [szenario …]
// Das Skript startet den gebauten Server selbst (eigener Temp-Ordner, Port 3997, Heap-Grenze wie ein kleiner Container),
// misst Arbeitsspeicher (RSS) und Antwortzeit von /api/health und räumt danach auf.
// Szenarien: login-keys, guest-tokens, presence, upload, scrypt, export (ohne Angabe: alle).
// Bericht: docs/reviews/last-und-ausfalltest-2026-12-18.md
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 3997;
const B = `http://127.0.0.1:${PORT}`;
const HEAP_MB = Number(process.env.PROBE_HEAP_MB ?? 512);
const only = process.argv.slice(2);
const want = (n) => !only.length || only.includes(n);
const W = { 'x-vw': '1' };

const dir = mkdtempSync(path.join(tmpdir(), 'vw-load-'));
const srv = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB}`, 'apps/server/dist/server.js'], {
  env: {
    ...process.env,
    DATA_DIR: dir,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    ADMIN_EMAIL: 'admin@last.local',
    TRUST_PROXY_HOPS: '0',
    NODE_NO_WARNINGS: '1'
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
let out = '';
let crashed = null;
srv.stdout.on('data', (d) => {
  out += d;
});
srv.stderr.on('data', (d) => {
  out += d;
});
srv.on('exit', (code, sig) => {
  crashed = `Server beendet (code ${code}, signal ${sig})`;
});

const mb = (n) => `${Math.round(n / 1024 / 1024)} MB`;
const rss = () => {
  try {
    return Number(readFileSync(`/proc/${srv.pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)[1]) * 1024;
  } catch {
    return 0;
  }
};
let peak = 0;
const sampler = setInterval(() => {
  peak = Math.max(peak, rss());
}, 50);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const setCookie = (r) => (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
async function req(method, p, body, headers = {}, cookie = '') {
  const h = { ...(cookie ? { cookie } : {}), ...headers };
  let payload = body;
  if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string' && !(body instanceof Uint8Array)) {
    h['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(B + p, { method, headers: h, body: payload });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* keine JSON-Antwort */
  }
  return { status: r.status, json, text, headers: r.headers };
}
/** Antwortzeit von /api/health: zeigt, ob die Ereignisschleife blockiert ist. */
async function healthMs() {
  const t = performance.now();
  try {
    await fetch(B + '/api/health', { signal: AbortSignal.timeout(30_000) });
  } catch {
    return Infinity;
  }
  return Math.round(performance.now() - t);
}
const results = [];
const report = (name, ok, info) => {
  results.push({ name, ok, info });
  console.log(ok ? 'OK  ' : 'FUND', name, info);
};

try {
  for (let i = 0; i < 100 && !/einrichten\//.test(out); i++) await sleep(100);
  const token = out.match(/einrichten\/([\w-]+)/)?.[1];
  if (!token) throw new Error('Server startet nicht:\n' + out);
  const admin = setCookie(await req('POST', `/api/setup/${token}`, { password: 'admin-passwort-123' }, W));
  const P = (
    await req('POST', '/api/projects', { name: 'Last', modules: ['notes', 'questionnaires', 'approvals', 'vspace', 'website'] }, W, admin)
  ).json;
  const g = (
    await req(
      'POST',
      `/api/projects/${P.id}/guests`,
      {
        label: 'Kunde',
        name: 'K',
        permissions: { notes: 'edit', website: 'edit', approvals: 'comment', questionnaires: 'comment', vspace: 'view' }
      },
      W,
      admin
    )
  ).json;
  const guest = setCookie(await req('POST', `/api/guest/${g.link.split('/g/')[1]}`, {}, W));
  const base = rss();
  console.log(`Start: RSS ${mb(base)}, Heap-Grenze ${HEAP_MB} MB, /api/health ${await healthMs()} ms`);

  // 1. Login-Bremse speichert jeden Schlüssel (IP|E-Mail) dauerhaft. E-Mail ohne Längengrenze.
  if (want('login-keys') && !crashed) {
    const before = rss();
    const big = 'x'.repeat(1_500_000);
    let n = 0;
    for (let i = 0; i < 400 && !crashed; i++) {
      try {
        await req('POST', '/api/login', { email: `${i}-${big}@a.de`, password: 'x' }, W);
        n++;
      } catch {
        break;
      }
    }
    await sleep(500);
    const grow = rss() - before;
    report(
      'Login: lange, wechselnde E-Mails (ohne Anmeldung)',
      !crashed && grow < 100 * 1024 * 1024,
      crashed ? `${crashed} nach ${n} Anfragen` : `${n} Anfragen, RSS +${mb(grow)}, bleibt belegt`
    );
  }

  // 2. Kundenlink-Bremse: jeder unbekannte Token legt einen Eintrag an.
  if (want('guest-tokens') && !crashed) {
    const before = rss();
    const N = 20_000;
    for (let i = 0; i < N; i += 200) {
      await Promise.all(
        Array.from({ length: 200 }, (_, j) => req('POST', `/api/guest/falsch-${i + j}-${Math.random()}`, {}, W).catch(() => null))
      );
    }
    await sleep(300);
    const grow = rss() - before;
    report('Kundenlink: 20.000 erfundene Tokens (ohne Anmeldung)', grow < 30 * 1024 * 1024, `RSS +${mb(grow)}`);
  }

  // 3. Anwesenheit: beliebige Datensatz-Kennungen werden nie aufgeräumt.
  if (want('presence') && !crashed) {
    const before = rss();
    const N = 30_000;
    for (let i = 0; i < N; i += 300) {
      await Promise.all(
        Array.from({ length: 300 }, (_, j) =>
          req('POST', `/api/projects/${P.id}/presence`, { resource: `notes:note:${'k'.repeat(50)}${i + j}` }, W, guest).catch(() => null)
        )
      );
    }
    await sleep(300);
    const grow = rss() - before;
    report('Anwesenheit: 30.000 erfundene Kennungen (Kunde)', grow < 30 * 1024 * 1024, `RSS +${mb(grow)}`);
  }

  // 4. Upload: Dateien werden vollständig im Arbeitsspeicher gesammelt, bevor Typ und Grenzen geprüft werden.
  if (want('upload') && !crashed) {
    const site = (await req('POST', `/api/p/${P.id}/m/website/ops`, { ops: [{ op: 'page.add', title: 'Start' }] }, W, admin)).json;
    const pageId = site?.pages?.[0]?.id;
    const s2 = (await req('POST', `/api/p/${P.id}/m/website/ops`, { ops: [{ op: 'block.add', pageId, label: 'Hero' }] }, W, admin)).json;
    const blockId = s2?.blocks?.[0]?.id;
    const chunk = Buffer.alloc(45 * 1024 * 1024, 0x41); // 45 MB „PDF“ mit falschem Inhalt
    const one = () => {
      const fd = new FormData();
      for (let i = 0; i < 6; i++) fd.append('file', new Blob([chunk], { type: 'application/pdf' }), `d${i}.pdf`);
      return req('POST', `/api/p/${P.id}/m/website/blocks/${blockId}/files`, fd, W, guest).catch((e) => ({ status: String(e) }));
    };
    peak = rss();
    const before = peak;
    const t = performance.now();
    const hp = (async () => {
      await sleep(1500);
      return healthMs();
    })();
    const rs = await Promise.all([one(), one(), one()]);
    const h = await hp;
    report(
      'Upload: 3 × 6 Dateien à 45 MB parallel (Kunde mit „edit“)',
      !crashed && peak - before < 400 * 1024 * 1024,
      crashed
        ? crashed
        : `Status ${rs.map((r) => r.status).join('/')}, Spitze RSS +${mb(peak - before)}, /api/health währenddessen ${h} ms, Dauer ${Math.round(performance.now() - t)} ms`
    );
  }

  // 5. Passwortprüfung (scrypt) blockiert die Ereignisschleife: 40 Fehlversuche gleichzeitig.
  if (want('scrypt') && !crashed) {
    const hp = (async () => {
      await sleep(20);
      return healthMs();
    })();
    const t = performance.now();
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        req('POST', '/api/login', { email: `admin@last.local`, password: `falsch-${i}` }, W).catch(() => null)
      )
    );
    const h = await hp;
    report(
      'Login: 40 Fehlversuche gleichzeitig',
      h < 500,
      `/api/health wartet ${h} ms (alle anderen Nutzer ebenso), Dauer ${Math.round(performance.now() - t)} ms`
    );
  }

  // 6. Export der Website-Texte mit vielen großen Blöcken (Kunde mit „view“ darf exportieren).
  if (want('export') && !crashed) {
    const html = '<p>' + 'Lorem ipsum dolor sit amet. '.repeat(7_000) + '</p>'; // ~196 KB, knapp unter der Grenze
    const site = (await req('GET', `/api/p/${P.id}/m/website/site`, undefined, {}, admin)).json;
    const pageId = site.pages[0].id;
    const ops = Array.from({ length: 50 }, (_, i) => ({ op: 'block.add', pageId, label: `B${i}` }));
    let s = (await req('POST', `/api/p/${P.id}/m/website/ops`, { ops }, W, admin)).json;
    s = (await req('POST', `/api/p/${P.id}/m/website/ops`, { ops }, W, admin)).json;
    for (const b of s.blocks) {
      const w = await req('PUT', `/api/p/${P.id}/m/website/blocks/${b.id}/text`, { html }, W, admin);
      if (w.status !== 200) {
        console.log('  Text speichern:', w.status, w.text.slice(0, 200));
        break;
      }
    }
    peak = rss();
    const before = peak;
    const hp = (async () => {
      await sleep(30);
      return healthMs();
    })();
    const t = performance.now();
    const rs = await Promise.all(
      Array.from({ length: 10 }, () => req('GET', `/api/p/${P.id}/m/website/export?format=md`, undefined, {}, guest))
    );
    console.log('  Exportgröße', mb(rs[0].text.length), 'Blöcke', s.blocks.length);
    const h = await hp;
    report(
      'Export: 10 gleichzeitige Exporte, ~20 MB Text (Kunde)',
      !crashed && h < 500 && peak - before < 200 * 1024 * 1024,
      `Status ${[...new Set(rs.map((r) => r.status))].join('/')}, Spitze RSS +${mb(peak - before)}, /api/health ${h} ms, Dauer ${Math.round(performance.now() - t)} ms`
    );
  }
} catch (e) {
  console.error('Abbruch:', e);
} finally {
  clearInterval(sampler);
  console.log(`Ende: RSS ${mb(rss())}, Spitze ${mb(peak)}${crashed ? ', ' + crashed : ''}`);
  srv.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}
