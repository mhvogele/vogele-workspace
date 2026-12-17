import { afterEach, describe, expect, it } from 'vitest';
import questionnaires from '../src/server';
import { toCsv, validateAnswers, type Question } from '../src/schema';
import { project, testApp } from '../../../apps/server/test/helpers';
import { enableClaude, fakeClaude } from '../../../apps/server/test/fixtures';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

const base = (pid: string) => `/api/p/${pid}/m/questionnaires`;
const QUESTIONS: Question[] = [
  { id: 'h', type: 'heading', label: 'Zur Firma', help: '', required: false, options: [] },
  { id: 'name', type: 'text', label: 'Firmenname', help: '', required: true, options: [] },
  { id: 'ziel', type: 'single', label: 'Ziel', help: '', required: true, options: ['Leads', 'Marke'] },
  { id: 'kanal', type: 'multi', label: 'Kanäle', help: '', required: false, options: ['Web', 'Print', 'Social'] },
  { id: 'note', type: 'scale', label: 'Zufriedenheit', help: '', required: false, options: [] },
  { id: 'ok', type: 'yesno', label: 'Newsletter?', help: '', required: false, options: [] }
];

async function setup() {
  t = await testApp([questionnaires]);
  t.user('a@vogele.io', 'admin');
  const a = await t.login('a@vogele.io');
  const p = await project(a, ['questionnaires']);
  const f = await a.post(`${base(p.id)}/forms`, { title: 'Website-Briefing', questions: QUESTIONS, consentText: 'Ich stimme zu.' });
  expect(f.status).toBe(200);
  return { a, p, f: f.json };
}

describe('Antworten prüfen', () => {
  it('verlangt Pflichtfelder und erlaubt nur bekannte Optionen', () => {
    expect(validateAnswers(QUESTIONS, {})).toEqual({ ok: false, error: 'Bitte „Firmenname“ beantworten.' });
    expect(validateAnswers(QUESTIONS, { name: 'X', ziel: 'Umsatz' }).ok).toBe(false);
    expect(validateAnswers(QUESTIONS, { name: 'X', ziel: 'Leads', note: 7 }).ok).toBe(false);
    const ok = validateAnswers(QUESTIONS, { name: 'X', ziel: 'Leads', kanal: ['Web', 'Web'], note: '4', ok: true, fremd: 'weg' });
    expect(ok).toEqual({ ok: true, answers: { name: 'X', ziel: 'Leads', kanal: ['Web'], note: 4, ok: true } });
  });

  it('CSV entschärft Formeln und setzt Anführungszeichen', () => {
    const csv = toCsv([['a;b', '=SUMME(A1)', 'x"y']]);
    expect(csv).toBe('\ufeff"a;b";\'=SUMME(A1);"x""y"\r\n');
  });

  it('lehnt Auswahlfragen ohne Optionen ab', async () => {
    t = await testApp([questionnaires]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['questionnaires']);
    const r = await a.post(`${base(p.id)}/forms`, { title: 'X', questions: [{ id: 'q', type: 'single', label: 'Wahl', options: ['nur eine'] }] });
    expect(r.status).toBe(400);
  });
});

describe('Fragebögen teilen und beantworten', () => {
  it('Entwurf ist nicht öffentlich, offener Link nimmt Antworten an', async () => {
    const { a, p, f } = await setup();
    expect(f.status).toBe('draft');
    expect(f.link).toBeNull();
    const shared = await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open' });
    expect(shared.json.link).toMatch(/^https:\/\/ws\.test\/o\/questionnaires\/f\//);
    const token = shared.json.link.split('/f/')[1];

    const anon = t.client();
    const pub = await anon.get(`/api/public/m/questionnaires/f/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.json.questions).toHaveLength(6);
    expect(pub.json.responses).toBeUndefined();

    const noConsent = await anon.post(`/api/public/m/questionnaires/f/${token}`, { answers: { name: 'GTG', ziel: 'Marke' } });
    expect(noConsent.status).toBe(400);
    const bot = await anon.post(`/api/public/m/questionnaires/f/${token}`, { answers: { name: 'GTG', ziel: 'Marke' }, consent: true, website: 'spam' });
    expect(bot.status).toBe(200); // still verworfen, siehe F-04
    const sent = await anon.post(`/api/public/m/questionnaires/f/${token}`, { name: 'Erika', answers: { name: 'GTG', ziel: 'Marke', kanal: ['Web'], note: 5 }, consent: true });
    expect(sent.status).toBe(200);
    expect(sent.json.thanks).toContain('Vielen Dank');

    const rs = await a.get(`${base(p.id)}/forms/${f.id}/responses`);
    expect(rs.json).toHaveLength(1);
    expect(rs.json[0].respondent).toBe('Erika');
    expect(rs.json[0].consentAt).toBeTruthy();
    const sum = await a.get(`${base(p.id)}/forms/${f.id}/summary`);
    expect(sum.json.total).toBe(1);
    expect(sum.json.questions.find((q: any) => q.id === 'ziel').counts).toEqual({ Leads: 0, Marke: 1 });
    expect(sum.json.questions.find((q: any) => q.id === 'note').average).toBe(5);

    const csv = await a.get(`${base(p.id)}/forms/${f.id}/export.csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('Firmenname');
    expect(csv.body).toContain('GTG');

    // Geschlossen: 410
    await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'closed' });
    expect((await anon.get(`/api/public/m/questionnaires/f/${token}`)).status).toBe(410);
  });

  it('Passwort und Ablaufdatum schützen den Link', async () => {
    const { a, p, f } = await setup();
    const s = await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open', password: 'kunde123' });
    const token = s.json.link.split('/f/')[1];
    const anon = t.client();
    expect((await anon.get(`/api/public/m/questionnaires/f/${token}`)).json).toEqual({ needsPassword: true, title: 'Website-Briefing' });
    expect((await anon.post(`/api/public/m/questionnaires/f/${token}/open`, { password: 'falsch' })).status).toBe(403);
    expect((await anon.post(`/api/public/m/questionnaires/f/${token}/open`, { password: 'kunde123' })).json.title).toBe('Website-Briefing');
    expect((await anon.post(`/api/public/m/questionnaires/f/${token}`, { answers: { name: 'x', ziel: 'Leads' }, consent: true })).status).toBe(403);

    await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open', expiresAt: '2000-01-01T00:00:00.000Z' });
    expect((await anon.get(`/api/public/m/questionnaires/f/${token}`)).status).toBe(410);
  });

  it('bremst Passwort-Raten auf öffentlichen Links', async () => {
    const { a, p, f } = await setup();
    const token = (await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open', password: 'kunde123' })).json.link.split('/f/')[1];
    const anon = t.client();
    const codes: number[] = [];
    for (let i = 0; i < 40; i++) codes.push((await anon.post(`/api/public/m/questionnaires/f/${token}/open`, { password: 'falsch' + i })).status);
    expect(codes).toContain(403);
    expect(codes.at(-1)).toBe(429);
  });

  it('neuer Link macht den alten ungültig', async () => {
    const { a, p, f } = await setup();
    const one = (await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open' })).json.link.split('/f/')[1];
    const two = (await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open', renewLink: true })).json.link.split('/f/')[1];
    expect(one).not.toBe(two);
    expect((await t.client().get(`/api/public/m/questionnaires/f/${one}`)).status).toBe(404);
  });

  it('Kunden sehen nur offene Fragebögen und antworten mit „comment“', async () => {
    const { a, p, f } = await setup();
    const viewer = (await t.guest(a, p.id, { questionnaires: 'view' })).c;
    expect((await viewer.get(`${base(p.id)}/forms`)).json).toEqual([]);
    await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open' });
    const list = (await viewer.get(`${base(p.id)}/forms`)).json;
    expect(list).toHaveLength(1);
    expect(list[0].link).toBeUndefined();
    expect((await viewer.post(`${base(p.id)}/forms/${f.id}/answer`, { answers: { name: 'x', ziel: 'Leads' }, consent: true })).status).toBe(403);
    expect((await viewer.get(`${base(p.id)}/forms/${f.id}/responses`)).status).toBe(403);
    const commenter = (await t.guest(a, p.id, { questionnaires: 'comment' })).c;
    const r = await commenter.post(`${base(p.id)}/forms/${f.id}/answer`, { answers: { name: 'x', ziel: 'Leads' }, consent: true });
    expect(r.status).toBe(200);
    const rs = (await a.get(`${base(p.id)}/forms/${f.id}/responses`)).json;
    expect(rs[0]).toMatchObject({ respondent: 'Erika Muster', via: 'workspace' });
  });

  it('nach ersten Antworten bleiben Fragen erhalten', async () => {
    const { a, p, f } = await setup();
    const token = (await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open' })).json.link.split('/f/')[1];
    await t.client().post(`/api/public/m/questionnaires/f/${token}`, { answers: { name: 'x', ziel: 'Leads' }, consent: true });
    const without = QUESTIONS.filter((q) => q.id !== 'ziel');
    expect((await a.put(`${base(p.id)}/forms/${f.id}`, { title: 'X', questions: without })).status).toBe(409);
    const more = [...QUESTIONS, { id: 'neu', type: 'text', label: 'Neu', help: '', required: false, options: [] }];
    expect((await a.put(`${base(p.id)}/forms/${f.id}`, { title: 'X', questions: more })).status).toBe(200);
  });

  it('Löschfrist entfernt alte Antworten', async () => {
    const { a, p, f } = await setup();
    await a.put(`${base(p.id)}/forms/${f.id}`, { title: 'X', questions: QUESTIONS, retentionDays: 30 });
    const token = (await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open' })).json.link.split('/f/')[1];
    await t.client().post(`/api/public/m/questionnaires/f/${token}`, { answers: { name: 'x', ziel: 'Leads' } });
    await t.client().post(`/api/public/m/questionnaires/f/${token}`, { answers: { name: 'y', ziel: 'Leads' } });
    // eine Antwort künstlich altern lassen
    t.core.db.prepare(`UPDATE m_questionnaires_responses SET created_at = '2001-01-01T00:00:00.000Z' WHERE rowid = 1`).run();
    await t.core.maintenance();
    expect((await a.get(`${base(p.id)}/forms/${f.id}/responses`)).json).toHaveLength(1);
  });

  it('Claude entwirft Fragen mit eigenen Kennungen', async () => {
    t = await testApp([questionnaires], {
      aiFactory: fakeClaude({ parsed: () => ({ title: 'Briefing', intro: 'Hallo', questions: [{ type: 'text', label: 'Was?', help: '', required: true, options: [] }] }) })
    });
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['questionnaires']);
    await enableClaude(a, p.id);
    const d = await a.post(`${base(p.id)}/draft`, { briefing: 'Fragebogen für einen Website-Relaunch' });
    expect(d.status).toBe(200);
    expect(d.json.questions[0].id).toBeTruthy();
    // Entwurf lässt sich direkt speichern
    expect((await a.post(`${base(p.id)}/forms`, d.json)).status).toBe(200);
  });

  it('F-03/F-04/F-11: Einwilligung ist Pflicht, Bots werden still verworfen, keine IP gespeichert', async () => {
    const { a, p, f } = await setup();
    const token = (await a.post(`${base(p.id)}/forms/${f.id}/share`, { status: 'open' })).json.link.split('/f/')[1];
    const anon = t.client();
    const url = `/api/public/m/questionnaires/f/${token}`;
    const answers = { name: 'Firma', ziel: 'Leads' };
    const noConsent = await anon.post(url, { answers });
    expect(noConsent.status).toBe(400);
    expect(noConsent.json.error).toMatch(/Datenschutzhinweis/);
    const bot = await anon.post(url, { answers, consent: true, website: 'http://spam.example' });
    expect(bot.status).toBe(200);
    expect((await a.get(`${base(p.id)}/forms/${f.id}/responses`)).json).toHaveLength(0);
    const ok = await anon.raw('POST', url, { answers, consent: true }, { 'x-forwarded-for': '198.51.100.23', 'user-agent': 'Testbrowser/1.0' });
    expect(ok.status).toBe(200);
    const rows = JSON.stringify(t.core.db.prepare('SELECT * FROM m_questionnaires_responses').all());
    expect(rows).not.toContain('198.51.100.23');
    expect(rows).not.toContain('127.0.0.1');
    expect(rows).not.toContain('Testbrowser');
    const log = JSON.stringify(t.core.db.prepare("SELECT * FROM audit WHERE action = 'questionnaire.answered'").all());
    expect(log).not.toContain('198.51.100.23');
  });
});

