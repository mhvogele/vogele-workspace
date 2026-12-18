// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { moduleIndex } from '../src/modules';
import { serverModules } from '../../server/src/modules';

describe('Modulverzeichnis der Oberfläche', () => {
  it('Kennung und Name stimmen mit den geladenen Modulen überein', async () => {
    for (const entry of moduleIndex) {
      const mod = (await entry.load()).default;
      expect(mod.id).toBe(entry.id);
      expect(mod.name).toBe(entry.name);
    }
  });

  it('enthält genau die Module des Servers', () => {
    expect(moduleIndex.map((m) => m.id).sort()).toEqual(serverModules.map((m) => m.id).sort());
  });
});
