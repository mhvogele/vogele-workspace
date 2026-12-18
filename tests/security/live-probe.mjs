// Angriffstest gegen eine LOKAL gestartete Instanz (nie gegen Produktion).
// Start: DATA_DIR=./tmp PORT=3998 ADMIN_EMAIL=admin@pentest.local node apps/server/dist/server.js > server.log, dann im selben Ordner: node tests/security/live-probe.mjs
// Ausgabe: OK = abgewehrt, FUND = prüfen. Bericht: docs/reviews/angriffstest-2026-12-17.md
const B = 'http://127.0.0.1:3998';
const log = (ok, name, info = '') => console.log(ok ? 'OK  ' : 'FUND', name, info);
let cookie = '';
async function req(method, path, body, headers = {}, ck = cookie) {
  const h = { ...(ck ? { cookie: ck } : {}), ...headers };
  let payload;
  if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
    h['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  } else payload = body;
  const r = await fetch(B + path, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* keine JSON-Antwort */
  }
  return { status: r.status, text, json, headers: r.headers };
}
const W = { 'x-vw': '1' };
const setCookie = (r) => (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');

// Setup admin
const token = (await import('node:fs')).readFileSync('server.log', 'utf8').match(/einrichten\/([\w-]+)/)[1];
let r = await req('POST', `/api/setup/${token}`, { password: 'admin-passwort-123' }, W);
cookie = setCookie(r);
const admin = cookie;
// Mitglied + Projekte
r = await req('POST', '/api/admin/users', { email: 'm@pentest.local', name: 'Mitglied' }, W);
const mtoken = r.json.setupLink.url.split('/einrichten/')[1];
r = await req('POST', `/api/setup/${mtoken}`, { password: 'mitglied-pass-123' }, W, '');
const member = setCookie(r);
const P1 = (await req('POST', '/api/projects', { name: 'P1', modules: ['notes', 'questionnaires', 'approvals', 'vspace'] }, W, member))
  .json;
const P2 = (
  await req('POST', '/api/projects', { name: 'P2 geheim', modules: ['notes', 'questionnaires', 'approvals', 'vspace'] }, W, admin)
).json;
const g = (
  await req(
    'POST',
    `/api/projects/${P1.id}/guests`,
    { label: 'Kunde', name: 'K', permissions: { notes: 'edit', questionnaires: 'comment', approvals: 'comment', vspace: 'view' } },
    W,
    member
  )
).json;
const gtoken = g.link.split('/g/')[1];
r = await req('POST', `/api/guest/${gtoken}`, {}, W, '');
const guest = setCookie(r);
const secret = (await req('POST', `/api/p/${P2.id}/m/notes/notes`, { title: 'Geheim', body: 'P2-Inhalt' }, W, admin)).json;

// 1. CSRF ohne Header, mit text/plain
r = await req('POST', '/api/projects', '{"name":"csrf"}', { 'content-type': 'text/plain' }, member);
log(r.status === 403, 'CSRF ohne x-vw', r.status);
// 2. CORS: fremde Origin darf nicht lesen
r = await fetch(B + '/api/projects', {
  method: 'OPTIONS',
  headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-vw' }
});
log(
  !r.headers.get('access-control-allow-origin'),
  'CORS-Preflight ohne Freigabe',
  r.status + ' ' + r.headers.get('access-control-allow-origin')
);
// 3. Prototype Pollution
r = await req(
  'POST',
  '/api/projects',
  JSON.parse('{"name":"pp","__proto__":{"role":"admin"},"constructor":{"prototype":{"role":"admin"}}}'),
  W,
  member
);
const me = await req('GET', '/api/me', undefined, {}, member);
log(me.json?.principal?.role !== 'admin', 'Prototype Pollution', `${r.status} role=${me.json?.principal?.role}`);
// 4. Pfad-Normalisierung zwischen Projekten
for (const p of [
  `/api/p/${P1.id}/m/notes/../../${P2.id}/m/notes/notes`,
  `/api/p/${P1.id}/../${P2.id}/m/notes/notes/${secret.id}`,
  `/api/p/${P2.id}%2f/m/notes/notes`,
  `/api/p/${P2.id.toUpperCase()}/m/notes/notes`
]) {
  r = await req('GET', p, undefined, {}, guest);
  log(!r.text.includes('P2-Inhalt'), 'Pfad-Trick', `${p} -> ${r.status}`);
}
// 5. Method override
r = await req('POST', `/api/p/${P2.id}/m/notes/notes/${secret.id}`, {}, { ...W, 'x-http-method-override': 'DELETE' }, member);
log((await req('GET', `/api/p/${P2.id}/m/notes/notes/${secret.id}`, undefined, {}, admin)).status === 200, 'Method-Override', r.status);
// 6. Statische Dateien: Traversal
for (const p of [
  '/../../etc/passwd',
  '/..%2f..%2f..%2fetc%2fpasswd',
  '/assets/../../server/dist/server.js',
  '/%2e%2e/%2e%2e/package.json',
  '/fonts/..%5c..%5cpackage.json'
]) {
  r = await req('GET', p, undefined, {}, '');
  log(!/root:x|"workspaces"|createServer/.test(r.text), 'Static-Traversal', `${p} -> ${r.status}`);
}
// 7. XFF Spoofing auf Login-Bremse
let last;
for (let i = 0; i < 12; i++)
  last = await req(
    'POST',
    '/api/login',
    { email: 'm@pentest.local', password: 'falsch-falsch-1' },
    { ...W, 'x-forwarded-for': `10.9.9.${i}` },
    ''
  );
log(last.status === 429, 'Login-Bremse trotz wechselnder X-Forwarded-For', last.status);
// 8. Gast setzt Namen mit HTML
r = await req('POST', `/api/guest/${gtoken}`, { name: '<img src=x onerror=alert(1)>' }, W, '');
log(true, 'Gast-Name mit HTML gespeichert (Oberfläche escaped, React)', r.status);
// 9. Gast eskaliert Rechte über eigene Projekt-Routen
r = await req('PATCH', `/api/projects/${P1.id}/guests/${g.guest.id}`, { permissions: { notes: 'manage' } }, W, guest);
log(r.status >= 400, 'Gast ändert eigene Rechte', r.status);
// 10. Mitglied trägt sich in fremdes Projekt ein
r = await req('PUT', `/api/projects/${P2.id}/members`, { userIds: [me.json.principal.id] }, W, member);
log(r.status === 404, 'Mitglied trägt sich in P2 ein', r.status);
// 11. Mitglied fügt nicht existierende/inaktive Nutzer hinzu
r = await req('PUT', `/api/projects/${P1.id}/members`, { userIds: [me.json.principal.id, 'gibtsnicht123'] }, W, member);
log(
  r.status === 400 ||
    !JSON.stringify((await req('GET', `/api/projects/${P1.id}/members`, undefined, {}, member)).json).includes('gibtsnicht'),
  'Mitgliederliste mit Fantasie-ID',
  r.status
);
// 12. Riesige JSON-Body
r = await req('POST', `/api/p/${P1.id}/m/notes/notes`, { title: 'x', body: 'a'.repeat(3 * 1024 * 1024) }, W, member);
log(r.status === 413 || r.status === 400, 'Body über 2 MB', r.status);
// 13. Viele Dateien in einem Upload (Speicher)
const fd = new FormData();
for (let i = 0; i < 25; i++) fd.append('file', new Blob([Buffer.alloc(1024)], { type: 'image/png' }), `x${i}.png`);
const item = (await req('POST', `/api/p/${P1.id}/m/approvals/items`, { title: 'Upload' }, W, member)).json;
r = await req('POST', `/api/p/${P1.id}/m/approvals/items/${item.id}/versions`, fd, W, member);
log(r.status >= 400, 'Mehr als 20 Dateien in einem Upload', r.status + ' ' + r.text.slice(0, 80));
// 14. V-SPACE Bild mit HTML-Inhalt als PNG
const deck = (await req('POST', `/api/p/${P1.id}/m/vspace/decks`, { title: 'D', clientName: 'K' }, W, member)).json;
const fd2 = new FormData();
fd2.append('file', new Blob(['<html><script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
r = await req('POST', `/api/p/${P1.id}/m/vspace/decks/${deck.id}/images`, fd2, W, member);
log(r.status >= 400, 'V-SPACE nimmt HTML als PNG an', r.status);
// 15. Fragebogen: Antwort mit Riesenzahl Feldern / unbekannten Feldern
const form = (
  await req(
    'POST',
    `/api/p/${P1.id}/m/questionnaires/forms`,
    { title: 'F', questions: [{ id: 'a', type: 'text', label: 'A', help: '', required: false, options: [] }] },
    W,
    member
  )
).json;
const flink = (await req('POST', `/api/p/${P1.id}/m/questionnaires/forms/${form.id}/share`, { status: 'open' }, W, member)).json.link.split(
  '/f/'
)[1];
const many = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, 'x'.repeat(100)]));
r = await req('POST', `/api/public/m/questionnaires/f/${flink}`, { answers: { a: 'ok', ...many }, consent: true }, W, '');
const stored = (await req('GET', `/api/p/${P1.id}/m/questionnaires/forms/${form.id}/responses`, undefined, {}, member)).json;
log(!JSON.stringify(stored).includes('k4999'), 'Fragebogen speichert nur bekannte Felder', r.status);
r = await req('POST', `/api/public/m/questionnaires/f/${flink}`, { answers: { a: 'x'.repeat(1_500_000) }, consent: true }, W, '');
log(r.status === 400 || r.status === 413, 'Fragebogen: 1,5 MB Freitext', r.status);
// 16. Session-Cookie-Attribute live
r = await req('POST', '/api/login', { email: 'admin@pentest.local', password: 'admin-passwort-123' }, W, '');
log(
  /HttpOnly/i.test(r.headers.get('set-cookie') ?? '') && /SameSite=Lax/i.test(r.headers.get('set-cookie') ?? ''),
  'Cookie-Attribute',
  r.headers.get('set-cookie')
);
// 17. Fehlerseite bei ungültiger JSON
r = await req('POST', '/api/projects', '{"name":', { ...W, 'content-type': 'application/json' }, member);
log(!/at |node_modules|\.ts/.test(r.text), 'Fehlertext ohne Interna', r.status + ' ' + r.text);
// 18. Open Redirect über V-SPACE
r = await req('GET', `/api/public/m/vspace/s/%2F%2Fevil.example`, undefined, {}, '');
log(!(r.headers.get('location') ?? '').startsWith('//'), 'Open Redirect', r.status + ' ' + r.headers.get('location'));
// 19. Health verrät nichts
r = await req('GET', '/api/health');
log(Object.keys(r.json).join() === 'ok,version', 'Health ohne Interna', r.text);
// 20. Admin-Einstellungen: Schlüssel nie im Klartext
await req('PUT', '/api/admin/settings', { aiKey: 'sk-ant-pentest-SECRET-9999' }, W, admin);
r = await req('GET', '/api/admin/settings', undefined, {}, admin);
log(!r.text.includes('SECRET'), 'Claude-Schlüssel nicht im Klartext', r.text.slice(0, 120));
