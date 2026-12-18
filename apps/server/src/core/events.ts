/**
 * Ereignis-Bus innerhalb des Prozesses. Module melden hier, was passiert ist
 * (z. B. `approvals.decided`), andere Module oder der Kern können darauf reagieren,
 * ohne das Modul direkt zu kennen. Fehler eines Empfängers stören den Absender nicht.
 */
import type { EventBus } from '@vw/sdk/server';

/** Einfacher Ereignis-Bus zwischen Kern und Modulen (im selben Prozess). */
export class Events implements EventBus {
  private handlers = new Map<string, ((p: Record<string, unknown>) => void)[]>();
  constructor(private log: (msg: string, extra?: object) => void = () => {}) {}
  emit(event: string, payload: Record<string, unknown>) {
    for (const h of [...(this.handlers.get(event) ?? []), ...(this.handlers.get('*') ?? [])]) {
      try {
        h({ ...payload, event });
      } catch (e) {
        this.log(`Ereignis-Empfänger für ${event} fehlgeschlagen`, { error: String(e) });
      }
    }
  }
  on(event: string, handler: (p: Record<string, unknown>) => void) {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }
}
