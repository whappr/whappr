/** Whether a conversation is one-to-one or a group. */
export type ChatType = 'direct' | 'group';

/**
 * A WhatsApp conversation. `id` is opaque (e.g. `"1555123456@c.us"`, `"1203...@g.us"`):
 * store it and pass it back as-is, never parse it.
 */
export interface Chat {
  id: string;
  type: ChatType;
}

/**
 * A person: whoever sent a message or a reaction, a group member, a mention. WhatsApp knows people
 * by a phone-based id (`"1555123456@c.us"`), a privacy id (`"...@lid"`) that carries no phone
 * number, or both: `phone` and `lid` carry whichever it knows.
 */
export interface Participant {
  /**
   * Opaque id, the same for a person everywhere: phone-based when WhatsApp knows their phone number,
   * else their privacy id. A mention's `id` is the exception: exactly as WhatsApp wrote it in `text`.
   */
  id: string;
  /** Phone number in international format without `+` (e.g. `"1555123456"`), when WhatsApp knows it. */
  phone?: string;
  /** Privacy id (e.g. `"1234567890@lid"`), when WhatsApp knows it. */
  lid?: string;
  /** The display name the user set for themselves, when WhatsApp provides one. */
  name?: string;
  /** `true` when this is the account the gateway is paired with. */
  isMe: boolean;
}

/** Kinds of message that carry a downloadable file. */
export type MediaKind = 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker';

/**
 * What a message contains. `audio` is an attached audio file, `voice` a recorded voice
 * note. `unsupported` is anything the gateway doesn't model yet (polls, payments, ...) —
 * it's still delivered so the agent knows something arrived.
 */
export type MessageKind = 'text' | MediaKind | 'location' | 'contact' | 'unsupported';

/** Metadata of a message's file. The file itself is fetched via `GET /api/messages/:id/media`. */
export interface MediaInfo {
  mimeType: string;
  fileName?: string;
  /** In bytes. */
  size?: number;
  /** In seconds, for `audio`, `voice` and `video`. */
  duration?: number;
}

export interface Location {
  latitude: number;
  longitude: number;
  name?: string;
  address?: string;
}

export interface ContactCard {
  /** Raw vCard 3.0 text. */
  vcard: string;
}

/** The message being replied to (quoted), as known when the reply was received. */
export interface ReplyContext {
  id: string;
  /** `name` is usually absent when someone else wrote the quoted message. */
  sender: Participant;
  text?: string;
}

interface MessageBase {
  id: string;
  /** The conversation this message belongs to — the same for both directions. */
  chat: Chat;
  sender: Participant;
  /** When WhatsApp says the message was sent, ISO 8601. */
  timestamp: string;
  /** Body for `text`, caption for media. */
  text?: string;
  replyTo?: ReplyContext;
  /**
   * The participants @-mentioned in `text`. Always empty outside groups. WhatsApp writes each
   * one in `text` as `@` plus the part of `id` before the `@` (`@40712345678` for
   * `40712345678@c.us`, see `mentionToken`), so replace that token with the `name` before showing
   * `text` to anyone.
   * `name` is the contact's name as saved by the paired account, or else their own display name,
   * when either is known.
   */
  mentions: Participant[];
  /** `true` when the paired account is among `mentions`. */
  mentionsMe: boolean;
}

export interface TextMessage extends MessageBase {
  kind: 'text';
  text: string;
}

export interface MediaMessage extends MessageBase {
  kind: MediaKind;
  media: MediaInfo;
}

export interface LocationMessage extends MessageBase {
  kind: 'location';
  location: Location;
}

export interface ContactMessage extends MessageBase {
  kind: 'contact';
  contacts: ContactCard[];
}

export interface UnsupportedMessage extends MessageBase {
  kind: 'unsupported';
}

/** A normalized WhatsApp message. Narrow on `kind` to reach kind-specific fields. */
export type Message =
  | TextMessage
  | MediaMessage
  | LocationMessage
  | ContactMessage
  | UnsupportedMessage;
