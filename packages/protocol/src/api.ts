import type { ContactCard, Location, Message, Participant } from './messages.js';

// --- Session ---

export type SessionStatus =
  | 'starting'
  | 'awaiting_scan'
  | 'awaiting_code'
  | 'pairing_required'
  | 'ready'
  | 'failed'
  | 'disconnected';

/** The WhatsApp account the gateway is paired with. */
export interface SessionAccount {
  /** Opaque id, the same one `sender.id` carries on messages the account sent. */
  id: string;
  /** Phone number in international format without `+` (e.g. `"1555123456"`). */
  phone: string;
  /** The display name set on the account, when WhatsApp provides one. */
  name?: string;
}

/** How the gateway pairs: by QR code, or by a code entered on the phone (`PAIRING_PHONE_NUMBER`). */
export type PairingMethod = 'qr' | 'code';

/** The pairing window, while the session isn't paired. */
export interface SessionPairing {
  method: PairingMethod;
  /**
   * When the QR code or pairing code on screen stops being shown, ISO 8601, while `status` is
   * `awaiting_scan` or `awaiting_code`. After that the session is `pairing_required` again.
   */
  expiresAt: string | null;
  /**
   * When `POST /api/session/pair` may be called again, ISO 8601, while a pairing-code cooldown is
   * running. Always `null` for QR codes.
   */
  retryAt: string | null;
}

/**
 * `GET /api/session`. `POST /api/session/pair` → `202` shows a new QR code or sends a new pairing
 * code. `POST /api/session/logout` → `202` unpairs the account.
 */
export interface SessionState {
  status: SessionStatus;
  /** Pairing QR code as a data URL, while `status` is `awaiting_scan`. */
  qr: string | null;
  /** Pairing code to enter on the phone (e.g. `"ABCD1234"`), while `status` is `awaiting_code`. */
  code: string | null;
  /** The pairing window, while `status` is `awaiting_scan`, `awaiting_code` or `pairing_required`. */
  pairing: SessionPairing | null;
  /** The paired account, while `status` is `ready`. */
  account: SessionAccount | null;
  /**
   * Why the client couldn't start or authenticate, while `status` is `failed`. Why the last
   * pairing code couldn't be requested, while `status` is `pairing_required`.
   */
  error?: string;
}

// --- Health ---

/** The outcome of a webhook POST. */
export interface WebhookDelivery {
  /** When the attempt finished, ISO 8601. */
  at: string;
  /** `true` when the webhook answered with a 2xx status. */
  ok: boolean;
  /** The webhook's HTTP status. Absent when no response arrived (timeout, network error). */
  status?: number;
}

/** The health of the WhatsApp session. */
export interface SessionHealth {
  /** `false` once the session is `failed`, which it doesn't recover from by itself. */
  ok: boolean;
  /** The session's status, as `GET /api/session` reports it. */
  status: SessionStatus;
}

/**
 * `GET /health`. Unauthenticated, so it carries no URLs, account or error details. Answers
 * `200`, or `503` when `ok` is `false`.
 */
export interface HealthResponse {
  /**
   * Whether every component that makes the gateway unusable is healthy: today only the
   * `session`. Webhook failures don't change it.
   */
  ok: boolean;
  /** The gateway's version. */
  version: string;
  session: SessionHealth;
  /** The most recent webhook delivery since the gateway started, or `null` before the first. */
  webhook: WebhookDelivery | null;
}

// --- Messages ---

/**
 * A file to send, either fetched by the gateway from an `http(s)` `url` or inlined as base64
 * `data`. With a `url`, `mimeType` defaults to the response's `Content-Type` and `fileName`
 * to the URL's last path segment. The file is sent as what its `mimeType` implies (`image/*`,
 * `video/*`, `audio/*`, anything else as a document); set `as` to send audio as a `voice`
 * note, or any file as a `document`.
 */
export type MediaInput = {
  as?: 'voice' | 'document';
  fileName?: string;
} & ({ url: string; mimeType?: string } | { data: string; mimeType: string });

interface SendMessageBase {
  /** A chat id, or a phone number in international format without `+` (e.g. `"1555123456"`). */
  to: string;
  /** Id of a message in the same chat to reply to (quote). */
  replyTo?: string;
  /**
   * Participant ids to @-mention (`"40712345678@c.us"`, `"...@lid"`), as events carry them. Write
   * each one in `text` as its `mentionToken(id)` (`@40712345678`), the way received messages spell
   * mentions. Requires `text`.
   */
  mentions?: string[];
}

export interface SendTextRequest extends SendMessageBase {
  text: string;
  media?: never;
  location?: never;
  contact?: never;
}

export interface SendMediaRequest extends SendMessageBase {
  media: MediaInput;
  /** Caption. Ignored for `voice` and `audio`, which WhatsApp can't caption. */
  text?: string;
  location?: never;
  contact?: never;
}

/** A pin on a map. WhatsApp can't caption it, so there's no `text`. */
export interface SendLocationRequest extends SendMessageBase {
  location: Location;
  text?: never;
  media?: never;
  contact?: never;
}

/**
 * A contact card, as raw vCard text starting with `BEGIN:VCARD`. It can share any name and number,
 * on WhatsApp or not.
 */
export interface SendContactRequest extends SendMessageBase {
  contact: ContactCard;
  text?: never;
  media?: never;
  location?: never;
}

/**
 * `POST /api/messages` → `201 MessageResponse`: text, a file (`media`, with `text` as its caption),
 * a `location` or a `contact` card. With an `Idempotency-Key` header, the message is sent once per
 * key for 24h: a repeat with the same key answers with the message already sent.
 */
export type SendMessageRequest =
  | SendTextRequest
  | SendMediaRequest
  | SendLocationRequest
  | SendContactRequest;

/** `PATCH /api/messages/:id` → `200 MessageResponse`. */
export interface EditMessageRequest {
  text: string;
}

/** `PUT /api/messages/:id/reaction` → `204`. `DELETE` the same path to remove it. */
export interface SetReactionRequest {
  emoji: string;
}

export interface MessageResponse {
  message: Message;
}

/**
 * `GET /api/chats/:chatId/messages?limit=50` → `200`: the chat's latest messages, both
 * directions, oldest first. `limit` is 1–500 (default 50). Fewer may come back, since system
 * messages are skipped.
 */
export interface ListMessagesResponse {
  messages: Message[];
}

// Routes without a JSON body:
//   DELETE /api/messages/:id          → 204 (tries to delete for everyone, else for the account only)
//   GET    /api/messages/:id/media    → 200, the raw file (Content-Type, Content-Disposition)
//   PUT    /api/chats/:chatId/typing  → 204 (shows "typing…" for ~25s, or until a message is sent)
//   DELETE /api/chats/:chatId/typing  → 204
//   PUT    /api/chats/:chatId/recording → 204 (shows "recording audio…", like typing)
//   DELETE /api/chats/:chatId/recording → 204
//   POST   /api/chats/:chatId/read    → 204 (marks the chat as read)
//   DELETE /api/chats/:chatId         → 204 (deletes the chat on the paired account only;
//                                        `STILL_IN_GROUP` for a group the account hasn't left)
// `:chatId` accepts a phone number too, like `to` does.

// --- Groups ---

export interface GroupParticipant extends Participant {
  isAdmin: boolean;
}

export interface GroupSummary {
  id: string;
  name: string;
}

/** `GET /api/groups/:groupId`. */
export interface Group extends GroupSummary {
  participants: GroupParticipant[];
}

/** `GET /api/groups`: the groups the account is a member of. */
export interface ListGroupsResponse {
  groups: GroupSummary[];
}

/**
 * `POST /api/groups/:groupId/leave` → `204`. The body is optional. Answers `CHAT_NOT_FOUND` when
 * the account isn't a member.
 */
export interface LeaveGroupRequest {
  /**
   * Also deletes the group's chat and history on the paired account, never for the other members.
   * Defaults to `false`.
   */
  deleteChat?: boolean;
}

// `:groupId` must be a `…@g.us` id.

// --- Contacts ---

/**
 * `GET /api/contacts/:id` → `200`. `:id` is a participant id (`…@c.us`, `…@lid`) or a phone number;
 * `CONTACT_NOT_FOUND` for a number that isn't on WhatsApp. `name` is the contact's name as saved by
 * the paired account, or else their own display name.
 */
export interface Contact extends Participant {
  /** `true` for a WhatsApp Business account. */
  isBusiness: boolean;
  /** Their "About" text, unless their privacy settings hide it. */
  about?: string;
  /**
   * Their profile picture, unless they have none or their privacy settings hide it. A signed
   * WhatsApp URL that expires: download it soon rather than storing it.
   */
  pictureUrl?: string;
}

// --- Errors ---

/** Codes the gateway defines for WhatsApp-domain failures. */
export type DomainErrorCode =
  | 'NOT_READY'
  | 'NOT_AUTHENTICATED'
  | 'PAIRING_NOT_REQUIRED'
  | 'PAIRING_COOLDOWN'
  | 'RECIPIENT_NOT_FOUND'
  | 'CONTACT_NOT_FOUND'
  | 'CHAT_NOT_FOUND'
  | 'STILL_IN_GROUP'
  | 'MESSAGE_NOT_FOUND'
  | 'EDIT_NOT_ALLOWED'
  | 'MEDIA_NOT_FOUND'
  | 'MEDIA_UNAVAILABLE'
  | 'MEDIA_FETCH_FAILED'
  | 'MEDIA_TOO_LARGE'
  | 'OPERATION_FAILED';

/**
 * Either a {@link DomainErrorCode} or one derived from the HTTP status text (e.g.
 * `BAD_REQUEST`, `UNAUTHORIZED`) — an open set, so `string` is kept assignable.
 */
export type ErrorCode = DomainErrorCode | (string & {});

/** Body of every non-2xx response. */
export interface ErrorResponse {
  error: {
    code: ErrorCode;
    message: string;
  };
}
