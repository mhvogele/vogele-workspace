/**
 * Claude-Anbindung des Workspace (Anthropic Messages API).
 *
 * - Ein API-Schlüssel für den ganzen Workspace (Umgebung ANTHROPIC_API_KEY oder
 *   verschlüsselt in den Admin-Einstellungen). Nutzer brauchen kein Claude-Konto.
 * - Zwei Schalter: global (Admin) und je Projekt. Beide müssen an sein.
 * - Ohne Schlüssel oder ausgeschaltet antwortet jede KI-Funktion mit 409.
 * - Jede Nutzung wird im Projektprotokoll vermerkt (ohne Inhalt, nur Art und Tokens).
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import type { AiService } from '@vw/sdk/server';
import { HttpError } from '@vw/sdk/server';
import { get, type Db } from '../db';
import type { Settings } from './settings';

/** Claude-Modell, das der Workspace nutzt, solange in der Verwaltung nichts anderes eingestellt ist. */
export const DEFAULT_MODEL = 'claude-opus-5-5';

/** Kleinster gemeinsamer Nenner des SDK-Clients, damit Tests ihn ersetzen können. */
export interface ClaudeClient {
  beta: { messages: { create(params: any): Promise<any> } };
  messages: { parse(params: any): Promise<any> };
}

/** Erzeugt einen Claude-Client zu einem API-Schlüssel; in Tests durch eine Attrappe ersetzt. */
export type ClientFactory = (apiKey: string) => ClaudeClient;
/** Echter Client über das Anthropic-SDK. */
export const defaultFactory: ClientFactory = (apiKey) => new Anthropic({ apiKey }) as unknown as ClaudeClient;

/** Ein Beitrag im Assistenten-Gespräch. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** Einziger Weg zu Claude: prüft Schalter (global und je Projekt), holt den Schlüssel, protokolliert den Verbrauch. */
export class AiGateway {
  constructor(
    private db: Db,
    private settings: Settings,
    private envKey: string,
    private factory: ClientFactory,
    private onUse: (projectId: string, kind: string, usage: Record<string, unknown>) => void
  ) {}

  apiKey(): string {
    return this.settings.getSecret('core', 'anthropic_api_key') || this.envKey;
  }
  model(): string {
    return this.settings.get('core', 'ai_model', DEFAULT_MODEL);
  }
  globalEnabled(): boolean {
    return this.settings.get('core', 'ai_enabled', false) && !!this.apiKey();
  }
  isEnabled(projectId: string): boolean {
    if (!this.globalEnabled()) return false;
    const p = get<{ ai_enabled: number }>(this.db, 'SELECT ai_enabled FROM projects WHERE id = ?', projectId);
    return !!p?.ai_enabled;
  }
  private client(projectId: string): ClaudeClient {
    if (!this.isEnabled(projectId)) throw new HttpError(409, 'Claude ist für dieses Projekt ausgeschaltet.', 'ai_disabled');
    return this.factory(this.apiKey());
  }

  /** Mehrteiliges Gespräch (Assistent im Projekt). */
  async chat(projectId: string, system: string, turns: ChatTurn[], maxTokens = 16000): Promise<string> {
    const c = this.client(projectId);
    try {
      const res = await c.beta.messages.create({
        model: this.model(),
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system,
        messages: turns.map((t) => ({ role: t.role, content: t.content }))
      });
      this.onUse(projectId, 'chat', usageOf(res));
      if (res.stop_reason === 'refusal') return 'Dazu kann ich leider keine Antwort geben.';
      return textOf(res);
    } catch (e) {
      throw translate(e);
    }
  }

  service(): AiService {
    return {
      isEnabled: (projectId) => this.isEnabled(projectId),
      text: async ({ projectId, system, prompt, maxTokens }) =>
        this.chat(projectId, system, [{ role: 'user', content: prompt }], maxTokens),
      json: async <S extends z.ZodTypeAny>({
        projectId,
        system,
        prompt,
        schema,
        maxTokens
      }: {
        projectId: string;
        system: string;
        prompt: string;
        schema: S;
        maxTokens?: number;
      }) => {
        const c = this.client(projectId);
        try {
          const res = await c.messages.parse({
            model: this.model(),
            max_tokens: maxTokens ?? 16000,
            system,
            messages: [{ role: 'user', content: prompt }],
            output_config: { format: zodOutputFormat(schema as any) }
          });
          this.onUse(projectId, 'json', usageOf(res));
          if (res.stop_reason === 'refusal' || res.parsed_output == null) {
            throw new HttpError(422, 'Claude konnte dazu keinen Entwurf liefern. Bitte anders formulieren.', 'ai_no_output');
          }
          return res.parsed_output as z.infer<S>;
        } catch (e) {
          throw translate(e);
        }
      }
    };
  }
}

function textOf(res: any): string {
  return (res.content ?? [])
    .filter((b: any) => b.type === 'text')
    .map((b: any) => b.text)
    .join('\n')
    .trim();
}
function usageOf(res: any) {
  return { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0, model: res.model };
}
function translate(e: unknown): Error {
  if (e instanceof HttpError) return e;
  if (e instanceof Anthropic.AuthenticationError)
    return new HttpError(502, 'Der Claude-Schlüssel ist ungültig. Bitte in den Admin-Einstellungen prüfen.', 'ai_auth');
  if (e instanceof Anthropic.RateLimitError)
    return new HttpError(429, 'Claude ist gerade ausgelastet. Bitte gleich noch einmal versuchen.', 'ai_rate');
  if (e instanceof Anthropic.APIError) return new HttpError(502, 'Claude ist gerade nicht erreichbar.', 'ai_error');
  // Alles andere (z. B. unlesbare Antwort): verständliche Meldung statt „Interner Fehler“
  return new HttpError(502, 'Die Antwort von Claude konnte nicht verarbeitet werden. Bitte noch einmal versuchen.', 'ai_bad_output');
}
