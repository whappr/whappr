import type { ListMessagesResponse } from '@whappr/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Chats } from '../../whatsapp/chats.js';
import type { AppEnv } from '../app.js';
import { validateQuery } from '../middlewares.js';

const listMessagesSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

export function createChatsRoute(chats: Chats): Hono<AppEnv> {
  return new Hono<AppEnv>()
    .get('/:chatId/messages', validateQuery(listMessagesSchema), async (c) => {
      const { limit } = c.req.valid('query');
      const messages = await chats.listMessages(c.req.param('chatId'), limit);
      return c.json({ messages } satisfies ListMessagesResponse);
    })
    .put('/:chatId/typing', async (c) => {
      await chats.startTyping(c.req.param('chatId'));
      return c.body(null, 204);
    })
    .delete('/:chatId/typing', async (c) => {
      await chats.stopTyping(c.req.param('chatId'));
      return c.body(null, 204);
    })
    .put('/:chatId/recording', async (c) => {
      await chats.startRecording(c.req.param('chatId'));
      return c.body(null, 204);
    })
    .delete('/:chatId/recording', async (c) => {
      await chats.stopRecording(c.req.param('chatId'));
      return c.body(null, 204);
    })
    .post('/:chatId/read', async (c) => {
      await chats.markAsRead(c.req.param('chatId'));
      return c.body(null, 204);
    })
    .delete('/:chatId', async (c) => {
      await chats.delete(c.req.param('chatId'));
      return c.body(null, 204);
    });
}
