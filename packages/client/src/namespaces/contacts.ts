import type { Contact } from '@whappr/protocol';
import type { RequestOptions, Transport } from '../transport.js';

export interface ContactsApi {
  /**
   * GET /api/contacts/:id — a contact's profile, by participant id or phone number. Throws
   * `CONTACT_NOT_FOUND` for a number that isn't on WhatsApp, so it also checks a number before
   * you message it.
   */
  get(idOrPhone: string, options?: RequestOptions): Promise<Contact>;
}

export function createContactsApi(transport: Transport): ContactsApi {
  return {
    get(idOrPhone, options) {
      return transport.request<Contact>(
        { method: 'GET', path: `/api/contacts/${encodeURIComponent(idOrPhone)}` },
        options,
      );
    },
  };
}
