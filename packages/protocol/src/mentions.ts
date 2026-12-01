/**
 * How WhatsApp writes an @-mention of `id` in a message's text: `@` plus the part of the id before
 * the `@` (`"@40712345678"` for `"40712345678@c.us"`). Put it in `text` for each id in `mentions`
 * when sending, or find it in a received message's `text` to replace it with the mention's `name`.
 */
export function mentionToken(id: string): string {
  const at = id.indexOf('@');
  return `@${at === -1 ? id : id.slice(0, at)}`;
}
