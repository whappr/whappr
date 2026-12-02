import {
  type EditMessageRequest,
  type MediaInput,
  type MessageResponse,
  mentionToken,
  type SendMessageRequest,
  type SetReactionRequest,
} from '@whappr/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { ConfigService } from '../../config.js';
import { mediaTooLargeError } from '../../whatsapp/errors.js';
import type { Messages } from '../../whatsapp/messages.js';
import type { AppEnv } from '../app.js';
import { createIdempotency } from '../idempotency.js';
import { validateBody } from '../middlewares.js';

// Flat objects refined by hand rather than unions, so a bad request gets an error naming the
// field instead of zod's generic "Invalid input" for unions.
const mediaSchema = z
  .object({
    as: z.enum(['voice', 'document']).optional(),
    fileName: z.string().min(1).optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
    data: z.base64().optional(),
    mimeType: z.string().min(1).optional(),
  })
  .transform((media, ctx): MediaInput => {
    const { as, fileName, url, data, mimeType } = media;
    if (url !== undefined && data !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'set either url or data, not both', path: ['url'] });
    } else if (url !== undefined) {
      return { as, fileName, url, mimeType };
    } else if (data === undefined) {
      ctx.addIssue({ code: 'custom', message: 'url or data is required', path: ['url'] });
    } else if (mimeType === undefined) {
      ctx.addIssue({ code: 'custom', message: 'required with data', path: ['mimeType'] });
    } else {
      return { as, fileName, data, mimeType };
    }
    return z.NEVER;
  });

const sendMessageSchema = z
  .object({
    to: z.string().min(1),
    text: z.string().min(1).optional(),
    media: mediaSchema.optional(),
    replyTo: z.string().min(1).optional(),
    location: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        name: z.string().min(1).optional(),
        address: z.string().min(1).optional(),
      })
      .optional(),
    contact: z
      .object({
        // Anything else whatsapp-web.js would send as plain text, not as a card.
        vcard: z.string().trim().startsWith('BEGIN:VCARD', 'must start with BEGIN:VCARD'),
      })
      .optional(),
    mentions: z
      .array(z.string().regex(/^[^@\s]+@(c\.us|lid)$/, 'must be a participant id (…@c.us, …@lid)'))
      .min(1)
      .optional(),
  })
  .transform((body, ctx): SendMessageRequest => {
    const { to, text, media, location, contact, replyTo, mentions } = body;
    // One kind of message per request. `text` goes alone, or as the caption of `media`.
    const kinds = (['media', 'location', 'contact'] as const).filter(
      (kind) => body[kind] !== undefined,
    );
    for (const kind of kinds.slice(1)) {
      ctx.addIssue({ code: 'custom', message: `can't be sent with ${kinds[0]}`, path: [kind] });
    }
    if (text !== undefined && (location || contact)) {
      ctx.addIssue({
        code: 'custom',
        message: `can't be sent with ${location ? 'location' : 'contact'}`,
        path: ['text'],
      });
    }
    // WhatsApp only highlights a mention whose `@user` token is in the text.
    mentions?.forEach((id, index) => {
      const token = mentionToken(id);
      if (text?.includes(token)) return;
      ctx.addIssue({
        code: 'custom',
        message: `text must contain ${token}`,
        path: ['mentions', index],
      });
    });
    const common = { to, replyTo, mentions };
    if (media) return { ...common, media, text };
    if (location) return { ...common, location };
    if (contact) return { ...common, contact };
    if (text !== undefined) return { ...common, text };
    ctx.addIssue({
      code: 'custom',
      message: 'text, media, location or contact is required',
      path: ['text'],
    });
    return z.NEVER;
  }) satisfies z.ZodType<SendMessageRequest>;

// Inline `data` arrives base64-encoded (4 bytes per 3), plus room for the rest of the JSON.
const BODY_OVERHEAD_BYTES = 1024 * 1024;

function sendBodyLimit(mediaMaxBytes: number) {
  return bodyLimit({
    maxSize: Math.ceil((mediaMaxBytes * 4) / 3) + BODY_OVERHEAD_BYTES,
    onError: () => {
      throw mediaTooLargeError(mediaMaxBytes);
    },
  });
}

const editMessageSchema = z.object({
  text: z.string().min(1),
}) satisfies z.ZodType<EditMessageRequest>;

const setReactionSchema = z.object({
  emoji: z.string().min(1),
}) satisfies z.ZodType<SetReactionRequest>;

// RFC 6266 / RFC 8187: `filename*` carries non-ASCII names; encodeURIComponent leaves a few
// characters RFC 8187 doesn't allow unescaped.
function contentDisposition(fileName: string | undefined): string {
  if (!fileName) return 'attachment';
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}

export function createMessagesRoute(
  config: ConfigService<'mediaMaxBytes'>,
  messages: Messages,
): Hono<AppEnv> {
  const mediaMaxBytes = config.get('mediaMaxBytes');
  const withIdempotency = createIdempotency();

  return new Hono<AppEnv>()
    .post('/', sendBodyLimit(mediaMaxBytes), validateBody(sendMessageSchema), async (c) => {
      const request = c.req.valid('json');
      const message = await withIdempotency(c.req.header('Idempotency-Key'), () =>
        messages.send(request),
      );
      return c.json({ message } satisfies MessageResponse, 201);
    })
    .patch('/:id', validateBody(editMessageSchema), async (c) => {
      const { text } = c.req.valid('json');
      const message = await messages.edit(c.req.param('id'), text);
      return c.json({ message } satisfies MessageResponse);
    })
    .delete('/:id', async (c) => {
      await messages.delete(c.req.param('id'));
      return c.body(null, 204);
    })
    .get('/:id/media', async (c) => {
      const { data, mimeType, fileName } = await messages.downloadMedia(c.req.param('id'));
      return c.body(data, 200, {
        'Content-Type': mimeType,
        'Content-Length': String(data.byteLength),
        'Content-Disposition': contentDisposition(fileName),
      });
    })
    .put('/:id/reaction', validateBody(setReactionSchema), async (c) => {
      const { emoji } = c.req.valid('json');
      await messages.react(c.req.param('id'), emoji);
      return c.body(null, 204);
    })
    .delete('/:id/reaction', async (c) => {
      await messages.unreact(c.req.param('id'));
      return c.body(null, 204);
    });
}
