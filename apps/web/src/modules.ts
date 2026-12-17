/**
 * Liste der installierten Module (Oberflächen-Teil).
 * Gegenstück zu apps/server/src/modules.ts – beide Listen müssen übereinstimmen.
 */
import type { WebModule } from '@vw/sdk/web';
import notes from '@vw/module-notes/web';
import questionnaires from '@vw/module-questionnaires/web';
import approvals from '@vw/module-approvals/web';
import vspace from '@vw/module-vspace/web';
import website from '@vw/module-website/web';

export const webModules: WebModule[] = [website, notes, questionnaires, approvals, vspace];
export const webModule = (id: string) => webModules.find((m) => m.id === id);
