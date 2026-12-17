/**
 * Liste der installierten Module (Server-Teil).
 * Ein neues Modul: Ordner unter modules/<id> anlegen und hier eine Zeile ergänzen.
 * Die Oberfläche hat die gleiche Liste in apps/web/src/modules.ts.
 */
import type { ServerModule } from '@vw/sdk/server';
import notes from '@vw/module-notes/server';
import questionnaires from '@vw/module-questionnaires/server';
import approvals from '@vw/module-approvals/server';
import vspace from '@vw/module-vspace/server';

export const serverModules: ServerModule[] = [notes, questionnaires, approvals, vspace];
