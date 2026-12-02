import type { AnyWhapprEvent } from '@whappr/protocol';
import type { Logger } from 'pino';
import type { ConfigService } from '../config.js';
import { createChats } from './chats.js';
import { createContacts } from './contacts.js';
import { createEvents } from './events.js';
import { createGroups } from './groups.js';
import { phoneIdOf } from './lookup.js';
import { createMessages } from './messages.js';
import { createSession } from './session.js';

export type Whatsapp = ReturnType<typeof createWhatsapp>;

/**
 * The gateway's WhatsApp: the session, the operations the API exposes (grouped like its routes),
 * and the webhook events it emits.
 */
export function createWhatsapp(
  config: ConfigService<'mediaMaxBytes' | 'deviceName' | 'pairingPhoneNumber'>,
  logger: Logger,
) {
  const session = createSession(config, logger);
  const events = createEvents(session, logger);

  // The agent can't take calls: decline each one so the caller isn't left ringing. Calls placed from
  // the phone are the account's own and left alone.
  session.wa.on('call', (call) => {
    if (call.fromMe) return;
    const details = { from: call.from, isVideo: call.isVideo, isGroup: call.isGroup };
    call
      .reject()
      .then(() => logger.info(details, 'declined incoming call'))
      .catch((error) => logger.warn({ ...details, error }, 'failed to decline incoming call'));
  });

  return {
    session: {
      get state() {
        return session.state;
      },
      start: session.start,
      stop: session.stop,
      /** Unpairs the account, then restarts to show a new QR code, or to wait for `pair`. */
      logout: session.logout,
      /** Shows a new QR code or sends a new pairing code, while the session is `pairing_required`. */
      pair: session.pair,
    },
    messages: createMessages(config, session),
    chats: createChats(session),
    contacts: createContacts(session),
    groups: createGroups(session, events),

    onEvent(listener: (event: AnyWhapprEvent) => void): void {
      events.on('event', listener);
    },

    /** The phone-based (`@c.us`) id of a `@lid` account, or `null` if WhatsApp doesn't know it. */
    phoneIdOf(lid: string): Promise<string | null> {
      return phoneIdOf(session.ready(), lid);
    },
  };
}
