import type { SessionState } from '@whappr/protocol';
import type { RequestOptions, Transport } from '../transport.js';

export interface SessionApi {
  /** GET /api/session — pairing status, the QR code while awaiting a scan, and the paired account once ready. */
  get(options?: RequestOptions): Promise<SessionState>;
  /**
   * POST /api/session/pair — shows a new QR code or sends a new pairing code, while the session is
   * `pairing_required`. Pairing codes have a cooldown: see `pairing.retryAt`.
   */
  pair(options?: RequestOptions): Promise<void>;
  /**
   * POST /api/session/logout — unpairs the account; the gateway then shows a new QR code, or waits
   * for `pair()` when pairing by code.
   */
  logout(options?: RequestOptions): Promise<void>;
}

export function createSessionApi(transport: Transport): SessionApi {
  return {
    get(options) {
      return transport.request<SessionState>({ method: 'GET', path: '/api/session' }, options);
    },
    async pair(options) {
      await transport.request({ method: 'POST', path: '/api/session/pair' }, options);
    },
    async logout(options) {
      await transport.request({ method: 'POST', path: '/api/session/logout' }, options);
    },
  };
}
