import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { PairingMethod, SessionState } from '@whappr/protocol';
import type { Logger } from 'pino';
import qrcode from 'qrcode';
import wwebjs from 'whatsapp-web.js';
import type { ConfigService } from '../config.js';
import { WhatsappError } from './errors.js';

const { Client, LocalAuth } = wwebjs;

// Holds the paired session (`auth/`) and the WhatsApp Web version cache (`cache/`). Relative to
// the cwd and fixed on purpose: the Docker image pre-creates it node-owned for the volume mount.
const DATA_DIR = 'data';
// LocalAuth's userDataDir when no clientId is set.
const CHROMIUM_PROFILE_DIR = join(DATA_DIR, 'auth', 'session');

// One batch of QR refs: WhatsApp sends six on connect, the first lives 60 s and the others 20 s.
const QR_WINDOW_MS = 160_000;
// How long WhatsApp accepts a pairing code.
const CODE_TTL_MS = 180_000;
// The wait before the next pairing code, by how many were requested since the account last paired;
// the last value repeats. Each code notifies the phone, and WhatsApp answers `429 rate-overlimit`
// to a number after about six.
const CODE_COOLDOWNS_MS = [0, 0, 10 * 60_000, 30 * 60_000, 60 * 60_000];
// The longest `setInterval` delay. As the resend interval, it keeps whatsapp-web.js from
// requesting a new pairing code by itself.
const MAX_TIMER_MS = 2_147_483_647;

/** The paired account. `ids` holds every id it may appear under (phone-based and `@lid`). */
export interface Me {
  id: string;
  ids: ReadonlySet<string>;
  phone: string;
  lid?: string;
  name?: string;
}

/** The phone-based (`pn`) and privacy (`lid`) ids WhatsApp knows for someone. */
export interface KnownIds {
  pn?: string;
  lid?: string;
}

/** What every operation on WhatsApp needs: the client and the account it's paired with. */
export interface ReadyContext {
  wa: wwebjs.Client;
  me: Me;
  /** The ids WhatsApp knows for others, by any id of theirs, as `peopleOf` found them. */
  known: Map<string, KnownIds>;
}

type State =
  | { status: 'starting' }
  | { status: 'awaiting_scan'; qr: string }
  | { status: 'awaiting_code'; code: string }
  | { status: 'pairing_required'; error?: string }
  | { status: 'ready'; me: Me; known: Map<string, KnownIds> }
  | { status: 'failed'; error: string }
  | { status: 'disconnected' };

export type Session = ReturnType<typeof createSession>;

/**
 * Owns the whatsapp-web.js client and its lifecycle: pairing, restarts after a disconnect, logout.
 * Every state change goes through `set`.
 *
 * Pairing happens in windows: one run of the client that shows a QR code or a pairing code until
 * it expires, then stops the client. Only `pair()` opens one, except in QR mode, where every start
 * opens one by itself. WhatsApp rate-limits pairing codes, so a code window never opens by itself.
 */
export function createSession(
  config: ConfigService<'deviceName' | 'pairingPhoneNumber'>,
  logger: Logger,
) {
  const phoneNumber = config.get('pairingPhoneNumber');
  const method: PairingMethod = phoneNumber ? 'code' : 'qr';
  // Never given `pairWithPhoneNumber`: whatsapp-web.js would request a code on every start and
  // every 3 minutes after. The client always runs in QR mode, and `requestCode` asks for a code.
  const wa = new Client({
    // Left unset, whatsapp-web.js keeps its own.
    deviceName: config.get('deviceName'),
    authStrategy: new LocalAuth({ dataPath: join(DATA_DIR, 'auth') }),
    webVersionCache: { type: 'local', path: join(DATA_DIR, 'cache') },
    puppeteer: { args: ['--no-sandbox', '--disable-setuid-sandbox'] },
  });
  let state: State = { status: 'starting' };
  // The QR code being rendered. Any state change drops it, so a late render can't undo one.
  let pendingQr: string | null = null;
  let restartInFlight: Promise<void> | null = null;
  // Whether this run of the client may show a QR code or request a pairing code.
  let pairingWanted = false;
  let codeRequested = false;
  // The end of the open pairing window, while a QR code or pairing code is shown.
  let expiresAt: number | null = null;
  let windowTimer: NodeJS.Timeout | undefined;
  // Pairing codes requested since the account last paired, and when the next one may be.
  let codeAttempts = 0;
  let retryAt: number | null = null;

  function set(next: State): void {
    state = next;
    pendingQr = null;
    if (next.status !== 'awaiting_scan' && next.status !== 'awaiting_code') {
      clearTimeout(windowTimer);
      expiresAt = null;
    }
  }

  async function start(pair = method === 'qr'): Promise<void> {
    pairingWanted = pair;
    codeRequested = false;
    set({ status: 'starting' });
    try {
      await unlockChromiumProfile();
      await wa.initialize();
    } catch (error) {
      // Ending a pairing window destroys the client, which may cut its initialization short.
      if (state.status === 'pairing_required') return;
      logger.error({ error }, 'failed to initialize WhatsApp client');
      set({ status: 'failed', error: 'Failed to start the WhatsApp client' });
    }
  }

  async function stop(): Promise<void> {
    try {
      await wa.destroy();
    } finally {
      set({ status: 'disconnected' });
    }
  }

  async function logout(): Promise<void> {
    if (state.status !== 'ready') {
      throw new WhatsappError('Not authenticated', 'NOT_AUTHENTICATED');
    }
    try {
      await wa.logout();
    } finally {
      set({ status: 'disconnected' });
    }
    await restart();
  }

  function restart(pair?: boolean): Promise<void> {
    restartInFlight ??= (async () => {
      try {
        await wa.destroy();
      } catch (error) {
        logger.error({ error }, 'error destroying WhatsApp client during restart');
      }
      await start(pair);
    })().finally(() => {
      restartInFlight = null;
    });
    return restartInFlight;
  }

  /** Opens a new pairing window: a QR code to show, or a pairing code to send to the phone. */
  function pair(): void {
    if (state.status !== 'pairing_required') {
      throw new WhatsappError('The session is not waiting to be paired', 'PAIRING_NOT_REQUIRED');
    }
    if (retryAt !== null && Date.now() < retryAt) {
      const at = new Date(retryAt).toISOString();
      throw new WhatsappError(`Too many pairing codes; try again at ${at}`, 'PAIRING_COOLDOWN');
    }
    if (method === 'code') codeAttempts++;
    // Before the restart, so a second call can't slip in while the old client is destroyed.
    set({ status: 'starting' });
    void restart(true);
  }

  function openWindow(ms: number): void {
    expiresAt = Date.now() + ms;
    windowTimer = setTimeout(() => void endPairing(), ms);
  }

  /** Stops the client until `pair()`, starting a cooldown if it requested a pairing code. */
  async function endPairing(error?: string): Promise<void> {
    if (state.status === 'pairing_required') return;
    pairingWanted = false;
    if (codeAttempts > 0) {
      const cooldown = CODE_COOLDOWNS_MS[Math.min(codeAttempts, CODE_COOLDOWNS_MS.length) - 1] ?? 0;
      retryAt = Math.max(retryAt ?? 0, Date.now() + cooldown);
    }
    set({ status: 'pairing_required', error });
    try {
      await wa.destroy();
    } catch (error) {
      logger.error({ error }, 'error destroying WhatsApp client after pairing window');
    }
  }

  async function requestCode(number: string): Promise<void> {
    try {
      const code = await wa.requestPairingCode(number, true, MAX_TIMER_MS);
      if (state.status !== 'starting') return;
      openWindow(CODE_TTL_MS);
      set({ status: 'awaiting_code', code });
    } catch (error) {
      // Unless the client was stopped meanwhile, which fails the request too.
      if (state.status !== 'starting') return;
      logger.error({ error }, 'failed to request a pairing code');
      // Most likely WhatsApp's rate limit, which a retry right away would only extend.
      retryAt = Date.now() + (CODE_COOLDOWNS_MS.at(-1) ?? 0);
      await endPairing(
        "WhatsApp didn't send a pairing code. It may be limiting pairing for this number.",
      );
    }
  }

  /**
   * Removes a lock left by a Chromium that didn't exit cleanly. Chromium won't clear one
   * written under another hostname, which is every lock left by a previous container.
   */
  async function unlockChromiumProfile(): Promise<void> {
    await Promise.all(
      ['SingletonLock', 'SingletonCookie', 'SingletonSocket'].map((name) =>
        rm(join(CHROMIUM_PROFILE_DIR, name), { force: true }),
      ),
    );
  }

  async function resolveMe(): Promise<Me> {
    const { wid, pushname } = wa.info;
    const ids = new Set([wid._serialized]);
    let lid: string | undefined;
    try {
      const [entry] = await wa.getContactLidAndPhone([wid._serialized]);
      lid = entry?.lid || undefined;
      if (lid) ids.add(lid);
    } catch (error) {
      logger.warn({ error }, 'failed to resolve own @lid id; mentionsMe may miss mentions');
    }
    return { id: wid._serialized, ids, phone: wid.user, lid, name: pushname || undefined };
  }

  // Each new QR code, while the account isn't paired.
  wa.on('qr', (qr) => {
    if (!pairingWanted) {
      void endPairing();
      return;
    }
    if (phoneNumber) {
      // The first QR code only signals the client is ready to pair.
      if (!codeRequested) {
        codeRequested = true;
        void requestCode(phoneNumber);
      }
      return;
    }
    if (expiresAt === null) openWindow(QR_WINDOW_MS);
    pendingQr = qr;
    qrcode
      .toDataURL(qr)
      .then((dataUrl) => {
        if (pendingQr === qr) set({ status: 'awaiting_scan', qr: dataUrl });
      })
      .catch((error) => logger.error({ error }, 'failed to render QR code'));
  });

  // Scanned; still loading until `ready`.
  wa.on('authenticated', () => set({ status: 'starting' }));

  wa.on('ready', () => {
    const before = state;
    resolveMe()
      .then((me) => {
        // Unless the state changed meanwhile, e.g. the client disconnected and is restarting.
        if (state !== before) return;
        set({ status: 'ready', me, known: new Map() });
        codeAttempts = 0;
        retryAt = null;
      })
      .catch((error) => logger.error({ error }, 'failed to resolve the paired account'));
  });

  wa.on('auth_failure', (message) => {
    logger.error({ reason: message }, 'WhatsApp authentication failure');
    set({ status: 'failed', error: 'WhatsApp authentication failed' });
  });

  wa.on('disconnected', (reason) => {
    logger.error({ reason }, 'WhatsApp client disconnected');
    set({ status: 'disconnected' });
    void restart();
  });

  return {
    wa,

    get state(): SessionState {
      const pairing =
        state.status === 'awaiting_scan' ||
        state.status === 'awaiting_code' ||
        state.status === 'pairing_required';
      const error =
        state.status === 'failed' || state.status === 'pairing_required' ? state.error : undefined;
      return {
        status: state.status,
        qr: state.status === 'awaiting_scan' ? state.qr : null,
        code: state.status === 'awaiting_code' ? state.code : null,
        pairing: pairing
          ? {
              method,
              expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
              retryAt:
                retryAt !== null && retryAt > Date.now() ? new Date(retryAt).toISOString() : null,
            }
          : null,
        ...(error && { error }),
        account:
          state.status === 'ready'
            ? { id: state.me.id, phone: state.me.phone, name: state.me.name }
            : null,
      };
    },

    /** The client and paired account while ready, else `null`. */
    current(): ReadyContext | null {
      return state.status === 'ready' ? { wa, me: state.me, known: state.known } : null;
    },

    /** The client and paired account, or `NOT_READY` until the session is ready. */
    ready(): ReadyContext {
      if (state.status !== 'ready') {
        throw new WhatsappError('WhatsApp client is not ready', 'NOT_READY');
      }
      return { wa, me: state.me, known: state.known };
    },

    start: () => start(),
    stop,
    logout,
    pair,
  };
}
