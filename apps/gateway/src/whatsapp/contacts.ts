import type { Contact } from '@whappr/protocol';
import { WhatsappError } from './errors.js';
import { peopleOf } from './lookup.js';
import { participant } from './mappers.js';
import type { ReadyContext, Session } from './session.js';
import { chatTypeOf, optionalString } from './wweb.js';

export type Contacts = ReturnType<typeof createContacts>;

const contactNotFound = (idOrPhone: string) =>
  new WhatsappError(`${idOrPhone} is not on WhatsApp`, 'CONTACT_NOT_FOUND');

/**
 * The id of a participant id or phone number. A phone number is checked with WhatsApp; an id is
 * taken as given, since it comes from an event.
 */
async function resolveContactId({ wa }: ReadyContext, idOrPhone: string): Promise<string> {
  if (idOrPhone.includes('@')) {
    if (chatTypeOf(idOrPhone) !== 'direct') throw contactNotFound(idOrPhone);
    return idOrPhone;
  }
  const phoneNumber = idOrPhone.replace(/\D/g, '');
  const numberId =
    phoneNumber === ''
      ? null
      : await wa.getNumberId(phoneNumber).catch((cause) => {
          throw new WhatsappError('Failed to look up contact', 'OPERATION_FAILED', cause);
        });
  if (!numberId) throw contactNotFound(idOrPhone);
  return numberId._serialized;
}

export function createContacts(session: Session) {
  return {
    async get(idOrPhone: string): Promise<Contact> {
      const ctx = session.ready();
      const id = await resolveContactId(ctx, idOrPhone);
      const contact = await ctx.wa.getContactById(id).catch((cause) => {
        throw new WhatsappError('Failed to look up contact', 'OPERATION_FAILED', cause);
      });
      // Both are hidden by privacy settings rather than failing, so a failure only leaves them out.
      const [about, pictureUrl, people] = await Promise.all([
        contact.getAbout().catch(() => null),
        contact.getProfilePicUrl().catch(() => undefined),
        peopleOf(ctx, [id]),
      ]);
      const name = optionalString(contact.name) ?? optionalString(contact.pushname);
      return {
        ...participant(id, people, name),
        isBusiness: Boolean(contact.isBusiness),
        about: optionalString(about),
        pictureUrl: optionalString(pictureUrl),
      };
    },
  };
}
