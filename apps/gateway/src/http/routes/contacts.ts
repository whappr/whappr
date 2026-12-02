import type { Contact } from '@whappr/protocol';
import { Hono } from 'hono';
import type { Contacts } from '../../whatsapp/contacts.js';
import type { AppEnv } from '../app.js';

export function createContactsRoute(contacts: Contacts): Hono<AppEnv> {
  return new Hono<AppEnv>().get('/:id', async (c) => {
    return c.json((await contacts.get(c.req.param('id'))) satisfies Contact);
  });
}
