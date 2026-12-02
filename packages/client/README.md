# @whappr/client

[![CI](https://img.shields.io/github/actions/workflow/status/whappr/whappr/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/whappr/whappr/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@whappr/client?style=for-the-badge&logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/@whappr/client)
[![npm downloads](https://img.shields.io/npm/dw/@whappr/client?style=for-the-badge&logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/@whappr/client)
[![Last commit](https://img.shields.io/github/last-commit/whappr/whappr/main?style=for-the-badge&logo=github&logoColor=white&color=181717)](https://github.com/whappr/whappr/commits/main)

Typed client for the Whappr WhatsApp gateway.

> Whappr is under active development. Until v1 is released, any update may include breaking changes. It is
> recommended to pin exact versions.

Lets your AI agent send WhatsApp messages, media, reactions and typing indicators. Built on Web APIs only,
so it runs on Node and edge runtimes.

Requires a running [Whappr Gateway](https://github.com/whappr/whappr/tree/main/apps/gateway).

## Install

```sh
npm install @whappr/client
```

## Usage

```ts
import { createWhapprClient } from '@whappr/client';

const client = createWhapprClient({
  baseUrl: 'https://gateway.example.com',
  secret: process.env.SECRET_KEY!,
});

await client.messages.send({ to: '1555123456', text: 'Hello from Whappr!' });
```

In an agent, reply to the message you received, with "typing…" showing while your agent works:

```ts
await client.chats.whileTyping(chatId, async () => {
  const reply = await agent.generateReply(event.data); // may take longer than 25s
  return client.messages.send({ to: chatId, text: reply, replyTo: event.data.id });
});
```

Voice notes arrive as `kind: 'voice'`. Download them to transcribe:

```ts
if (event.type === 'message.received' && event.data.kind === 'voice') {
  const audio = await client.messages.downloadMedia(event.data.id);
  const form = new FormData();
  form.append('file', audio, 'voice.ogg'); // e.g. for a speech-to-text API
}
```

## Options

`createWhapprClient(options)` accepts:

| Option | Description |
|---|---|
| `baseUrl` | Required. Base URL of the gateway, e.g. `"https://gateway.example.com"`. |
| `secret` | Required. Shared secret configured on the gateway as `SECRET_KEY`, sent as a bearer token. |
| `fetch` | Override the `fetch` implementation used for requests, useful for testing or environments without a global `fetch` (default: global `fetch`). |
| `timeoutMs` | Per-request timeout in milliseconds. Requests that exceed this throw `WhapprTimeoutError` (default `10000`). |

```ts
const client = createWhapprClient({
  baseUrl: 'https://gateway.example.com',
  secret: process.env.SECRET_KEY!,
  timeoutMs: 5_000,
  fetch: customFetch, // e.g. undici's fetch, or a mock for tests
});
```

Every method also takes per-call options as its last argument:

| Option | Description |
|---|---|
| `signal` | An `AbortSignal` that cancels the call, which then throws `WhapprAbortError`. |
| `timeoutMs` | Overrides the client's `timeoutMs` for this call, e.g. to send or download a large file. |

```ts
await client.messages.downloadMedia(messageId, { timeoutMs: 60_000, signal: request.signal });
```

## API

Every method returns a `Promise` that rejects with a `WhapprClientError` on failure. See [Errors](#errors).

Method names follow the HTTP route they call: `get` / `list` read, `send` creates, `edit` changes, `delete`
deletes, and an action route (`POST …/leave`) gets its verb. Ids come first, then the request body, then
the [per-call options](#options).

Methods that return a message return the same normalized `Message` that webhook events carry. Every type of
the [wire contract](https://github.com/whappr/whappr/tree/main/packages/protocol) (`Message`,
`SendMessageRequest`, `SessionState`, ...) is re-exported from this package.

### Health

**`client.health()`** — Unauthenticated liveness check. Resolves with `{ ok, version, session, webhook }`
whenever the gateway answers, with `ok: false` once the session is `failed`, and throws if it can't be
reached. `webhook` is the most recent delivery since the gateway started (`{ at, ok, status? }`), or
`null` before the first, so you can tell whether your receiver is getting events:

```ts
const { ok, version, webhook } = await client.health();
if (!ok) console.error(`gateway ${version} is unhealthy`);
if (webhook && !webhook.ok) console.warn(`webhook failing: ${webhook.status ?? 'no response'}`);
```

### Session

**`client.session.get()`** — Reads the current WhatsApp session state (`starting`, `awaiting_scan`,
`awaiting_code`, `pairing_required`, `ready`, `failed` or `disconnected`), including the pairing QR code
(`qr`) while awaiting a scan, the pairing code (`code`) while awaiting one (with the gateway's
`PAIRING_PHONE_NUMBER` set), the pairing window (`pairing`: `method`, `expiresAt`, `retryAt`) while unpaired,
and the paired account (`id`, `phone`, `name`) once ready.

**`client.session.pair()`** — Shows a new QR code or sends a new pairing code, while the session is
`pairing_required`. Throws `PAIRING_COOLDOWN` until `pairing.retryAt`, and `PAIRING_NOT_REQUIRED` in any
other state.

**`client.session.logout()`** — Unpairs the account. The gateway then restarts and shows a new QR code, or
waits for `pair()` when pairing by code.

### Messages

Every `messages.*` call requires the session to be `ready`. Otherwise the gateway rejects it with the
`NOT_READY` error code.

**`client.messages.send({ to, text?, media?, location?, contact?, replyTo?, mentions? }, options?)`** —
Sends a message to a chat id or a phone number (international format, e.g. `"1555123456"`): `text`, a
file (`media`, with `text` as its caption), a `location` or a `contact` card, one per call. Set `replyTo`
to a message id to send it as a reply. Throws `RECIPIENT_NOT_FOUND` if the number isn't on WhatsApp.

`mentions` @-mentions participants by their ids, as events carry them. Write each one in `text` as its
`mentionToken(id)`, the way received messages spell mentions; the gateway rejects a mention whose token is
missing.

```ts
import { mentionToken } from '@whappr/client';

// In a group, reply to a message and @-mention its sender.
const { chat, sender, id } = event.data;
await client.messages.send({
  to: chat.id,
  text: `Thanks ${mentionToken(sender.id)}, I'm on it!`,
  mentions: [sender.id],
  replyTo: id,
});
```

The same token is how mentions appear in a received message's `text`, so `mentionToken` also finds them
when you replace each one with its `name`.

`media` sends a file, by `url` (fetched by the gateway) or as base64 `data` with a `mimeType`; `text`
becomes its caption. It's sent as what its MIME type implies unless you set `as`: `voice` for a voice note,
`document` for an attachment. See the
[gateway README](https://github.com/whappr/whappr/tree/main/apps/gateway#sending-media) for every field
and the `MEDIA_*` errors.

```ts
await client.messages.send({ to, text: 'Your invoice', media: { url: 'https://example.com/invoice.pdf' } });
await client.messages.send({ to, media: { data: base64Audio, mimeType: 'audio/ogg; codecs=opus', as: 'voice' } });
```

`location` sends a map pin (`latitude`, `longitude`, optional `name` and `address`). `contact` sends one
contact card as vCard text starting with `BEGIN:VCARD`, the same shape received contact messages carry:

```ts
await client.messages.send({ to, location: { latitude: 44.4268, longitude: 26.1025, name: 'Office' } });
await client.messages.send({
  to,
  contact: { vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:Support\nTEL;type=CELL;waid=40712345678:+40 712 345 678\nEND:VCARD' },
});
```

Large files can take longer than the client's `timeoutMs`; pass `{ timeoutMs }` as `options` to extend it
for one call. A timeout means the gateway didn't answer in time, not that the message wasn't sent. To
retry safely, pass an `idempotencyKey`: the gateway sends one message per key for 24 hours and answers
a repeat with the message it already sent. Deriving the key from the event you reply to also keeps the
reply from being sent twice if you process that event again, e.g. after a crash:

```ts
await client.messages.send(
  { to: event.data.chat.id, text: reply, replyTo: event.data.id },
  { idempotencyKey: `reply:${event.data.id}` },
);
```

**`client.messages.edit(messageId, { text })`** — Edits the text of a message you previously sent. Throws
`EDIT_NOT_ALLOWED` if WhatsApp no longer permits editing it (e.g. too old).

**`client.messages.delete(messageId)`** — Tries to delete a message for everyone. When WhatsApp doesn't
allow that (someone else's message outside a group you admin, or one too old), it's deleted for the
paired account only, and the call still succeeds.

**`client.messages.downloadMedia(messageId, options?)`** — Downloads a message's file as a `Blob`
(`blob.type` is its MIME type; the file name, if any, is in the event's `media.fileName`). Throws
`MEDIA_NOT_FOUND`, `MEDIA_UNAVAILABLE` (WhatsApp no longer serves it) or `MEDIA_TOO_LARGE` (over the
gateway's `MEDIA_MAX_SIZE`).

**`client.messages.react(messageId, { emoji })`** — Sets, or replaces, your reaction on a message.

**`client.messages.unreact(messageId)`** — Removes your reaction from a message.

### Chats

Every `chats.*` call accepts a chat id or a phone number, and throws `CHAT_NOT_FOUND` for a chat that
doesn't exist.

**`client.chats.listMessages(chatId, { limit? })`** — The chat's latest messages, sent and received,
oldest first, in the same shape events carry. `limit` is 1–500 (default 50). Fewer may come back, since
system messages are skipped. Use it to catch up after downtime or a failed webhook: the gateway stores
nothing, but WhatsApp does.

**`client.chats.startTyping(chatId)`** / **`client.chats.stopTyping(chatId)`** — Shows or clears
"typing…" in a chat. WhatsApp clears it by itself after about 25 seconds or when you send a message.

**`client.chats.whileTyping(chatId, task)`** — Shows "typing…" for as long as `task` runs, refreshing it
before it expires, and clears it afterwards. Returns whatever `task` returns. Best-effort: a failure to show
the indicator never fails `task`.

**`client.chats.startRecording(chatId)`** / **`client.chats.stopRecording(chatId)`** /
**`client.chats.whileRecording(chatId, task)`** — The same for "recording audio…", e.g. while your agent
generates a voice reply.

**`client.chats.markAsRead(chatId)`** — Marks the chat's messages as read (blue ticks).

**`client.chats.delete(chatId)`** — Deletes the chat and its history on the paired account only. A group's
chat can only be deleted once the account left it, e.g. after being removed: throws `STILL_IN_GROUP` while
it's a member.

### Groups

Every `groups.*` call takes a group chat id (`…@g.us`), and throws `CHAT_NOT_FOUND` for anything else.

**`client.groups.list(options?)`** — The groups the account is a member of, as `{ id, name }`.
Slow on accounts with many groups, since the gateway refreshes each one from WhatsApp. Pass
`{ timeoutMs }` to extend the client's timeout for this call.

**`client.groups.get(groupId)`** — The group with its `participants` (`{ id, phone?, lid?, name?, isMe, isAdmin }`).
Throws `CHAT_NOT_FOUND` for a group the account isn't in.

**`client.groups.leave(groupId, { deleteChat? })`** — Leaves the group. Set `deleteChat: true` to also
delete its chat and history on the paired account. Throws `CHAT_NOT_FOUND` for a group the account isn't in.

To delete the chat of a group the account already left, use `client.chats.delete(groupId)`. Deleting only
ever affects the paired account: the group and its history stay for the other members.

### Contacts

**`client.contacts.get(idOrPhone)`** — A contact's profile, by participant id or phone number:
`{ id, phone?, lid?, name?, isMe, isBusiness, about?, pictureUrl? }`. Throws `CONTACT_NOT_FOUND` for a
number that isn't on WhatsApp, so it also checks a number before you message it. `about` and `pictureUrl`
are left out when hidden by the contact's privacy settings; `pictureUrl` expires, so download it soon.

```ts
const contact = await client.contacts.get('40712345678');
const greeting = contact.name ? `Hi ${contact.name}!` : 'Hi!';
```

## Errors

Every failure extends `WhapprClientError`, so one `catch` handles them all. You can also narrow to a
specific subclass:

- `WhapprApiError` — the gateway returned an error response; check `.status` and `.code` (e.g. `NOT_READY`).
  `.requestId` is the id the gateway's logs carry for the request.
- `WhapprNetworkError` — the request couldn't reach the gateway
- `WhapprTimeoutError` — the request timed out
- `WhapprAbortError` — the call was cancelled through its `signal`
- `WhapprParseError` — the gateway returned a malformed response

```ts
import { WhapprApiError, WhapprClientError } from '@whappr/client';

try {
  await client.messages.send({ to: '1555123456', text: 'Hi' });
} catch (error) {
  if (error instanceof WhapprApiError && error.code === 'NOT_READY') {
    // session isn't connected yet, poll client.session.get()
  } else if (error instanceof WhapprClientError) {
    // any other client/network/timeout failure
  } else {
    throw error;
  }
}
```

The full list of error codes is in the
[gateway README](https://github.com/whappr/whappr/tree/main/apps/gateway#errors).

## Contributing

Pull requests are welcome.

## License

MIT © [Alexandru Bau](https://github.com/alexandrubau) and Whappr contributors.
