/**
 * Beispielmodus (npm run demo): legt zwei Projekte mit Inhalten in allen Modulen an,
 * und zwar nur einmal.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import website from '../../../modules/website/src/server';
import notes from '../../../modules/notes/src/server';
import questionnaires from '../../../modules/questionnaires/src/server';
import approvals from '../../../modules/approvals/src/server';
import vspace from '../../../modules/vspace/src/server';
import { seedDemo } from '../src/demo';
import { testApp } from './helpers';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await t?.cleanup();
});

describe('Beispielmodus', () => {
  it('legt Beispielprojekte mit Inhalten an und wiederholt das nicht', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    t = await testApp([website, notes, questionnaires, approvals, vspace]);
    t.user('chef@demo.local', 'admin');
    await seedDemo(t.app, t.core);

    const c = await t.login('chef@demo.local');
    const projects = (await c.get('/api/projects')).json.projects ?? (await c.get('/api/projects')).json;
    expect(projects.length).toBe(2);
    const p1 = projects.find((p: any) => p.modules?.includes('approvals')) ?? projects[0];

    const site = (await c.get(`/api/p/${p1.id}/m/website/site`)).json;
    expect(site.pages.length).toBeGreaterThan(10);
    expect(site.blocks.length).toBeGreaterThan(10);
    expect(
      (await c.get(`/api/p/${p1.id}/m/notes/notes`)).json.notes?.length ?? (await c.get(`/api/p/${p1.id}/m/notes/notes`)).json.length
    ).toBe(3);
    const decks = (await c.get(`/api/p/${p1.id}/m/vspace/decks`)).json;
    expect((decks.decks ?? decks).length).toBe(1);

    await seedDemo(t.app, t.core);
    const again = (await c.get('/api/projects')).json;
    expect((again.projects ?? again).length).toBe(2);
  });
});
