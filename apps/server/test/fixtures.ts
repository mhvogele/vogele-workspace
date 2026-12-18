/** Kleine Testdateien und ein Claude-Ersatz für Tests ohne Netz. */
import type { ClientFactory } from '../src/core/ai';

/** 1×1-PNG */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
/** Kleinste gültige PDF-Signatur (für Upload-Prüfungen reicht der Kopf) */
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
export const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

/** Ersatz für den Anthropic-Client. `json` liefert, was `parsed` zurückgibt. */
export function fakeClaude(opts: { text?: string; parsed?: (params: any) => unknown; calls?: any[] } = {}): ClientFactory {
  return () => ({
    beta: {
      messages: {
        create: async (params: any) => {
          opts.calls?.push({ kind: 'chat', params });
          return {
            content: [{ type: 'text', text: opts.text ?? 'Antwort von Claude' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 10, output_tokens: 5 },
            model: params.model
          };
        }
      }
    },
    messages: {
      parse: async (params: any) => {
        opts.calls?.push({ kind: 'json', params });
        return {
          parsed_output: opts.parsed?.(params) ?? {},
          stop_reason: 'end_turn',
          usage: { input_tokens: 10, output_tokens: 5 },
          model: params.model
        };
      }
    }
  });
}

/** Claude im Workspace (Admin) und im Projekt einschalten */
export async function enableClaude(
  admin: { put: (u: string, b?: unknown) => Promise<any>; patch: (u: string, b?: unknown) => Promise<any> },
  projectId: string
) {
  const s = await admin.put('/api/admin/settings', { aiEnabled: true, aiKey: 'sk-ant-test-0000' });
  if (s.status !== 200) throw new Error(s.body);
  const p = await admin.patch(`/api/projects/${projectId}`, { aiEnabled: true });
  if (p.status !== 200) throw new Error(p.body);
}
