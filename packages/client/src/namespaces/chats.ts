import type { ListMessagesResponse, Message } from '@whappr/protocol';
import type { RequestOptions, Transport } from '../transport.js';

// WhatsApp clears "typing…" and "recording audio…" after ~25s, so `whileTyping` and
// `whileRecording` re-send it a little before that.
const STATE_REFRESH_MS = 20_000;

export interface ListMessagesInput {
  /** 1–500, default 50. */
  limit?: number;
}

export interface ChatsApi {
  /**
   * GET /api/chats/:chatId/messages — the chat's latest messages, both directions, oldest first.
   * Fewer than `limit` may come back, since system messages are skipped.
   */
  listMessages(
    chatId: string,
    input?: ListMessagesInput,
    options?: RequestOptions,
  ): Promise<Message[]>;
  /** PUT /api/chats/:chatId/typing — shows "typing…" for ~25s, or until you send a message. */
  startTyping(chatId: string, options?: RequestOptions): Promise<void>;
  /** DELETE /api/chats/:chatId/typing */
  stopTyping(chatId: string, options?: RequestOptions): Promise<void>;
  /**
   * PUT /api/chats/:chatId/recording — shows "recording audio…" for ~25s, or until you send a
   * message.
   */
  startRecording(chatId: string, options?: RequestOptions): Promise<void>;
  /** DELETE /api/chats/:chatId/recording */
  stopRecording(chatId: string, options?: RequestOptions): Promise<void>;
  /** POST /api/chats/:chatId/read — marks the chat's messages as read. */
  markAsRead(chatId: string, options?: RequestOptions): Promise<void>;
  /**
   * DELETE /api/chats/:chatId — deletes the chat and its history on the paired account only. A
   * group's chat can only be deleted once the account left it: throws `STILL_IN_GROUP` before.
   */
  delete(chatId: string, options?: RequestOptions): Promise<void>;
  /**
   * Shows "typing…" in the chat for as long as `task` runs, then clears it. Best-effort:
   * failing to show or clear the indicator never fails `task`, whose result or error passes
   * through unchanged.
   */
  whileTyping<T>(chatId: string, task: () => Promise<T>): Promise<T>;
  /**
   * Shows "recording audio…" in the chat for as long as `task` runs, e.g. while generating a voice
   * reply, then clears it. Best-effort, like `whileTyping`.
   */
  whileRecording<T>(chatId: string, task: () => Promise<T>): Promise<T>;
}

function chatPath(chatId: string, suffix = ''): string {
  return `/api/chats/${encodeURIComponent(chatId)}${suffix}`;
}

type ChatState = 'typing' | 'recording';

export function createChatsApi(transport: Transport): ChatsApi {
  const setState = async (
    method: 'PUT' | 'DELETE',
    state: ChatState,
    chatId: string,
    options?: RequestOptions,
  ): Promise<void> => {
    await transport.request({ method, path: chatPath(chatId, `/${state}`) }, options);
  };

  /** Shows `state` while `task` runs, refreshing it before WhatsApp clears it, then clears it. */
  async function whileState<T>(state: ChatState, chatId: string, task: () => Promise<T>) {
    const show = () => setState('PUT', state, chatId).catch(() => {});
    let inFlight = show();
    const timer = setInterval(() => {
      inFlight = show();
    }, STATE_REFRESH_MS);

    try {
      return await task();
    } finally {
      clearInterval(timer);
      // A request to show it landing after the clear would show the indicator again.
      await inFlight;
      await setState('DELETE', state, chatId).catch(() => {});
    }
  }

  return {
    async listMessages(chatId, input, options) {
      const query = input?.limit === undefined ? '' : `?limit=${input.limit}`;
      const { messages } = await transport.request<ListMessagesResponse>(
        { method: 'GET', path: chatPath(chatId, `/messages${query}`) },
        options,
      );
      return messages;
    },
    startTyping: (chatId, options) => setState('PUT', 'typing', chatId, options),
    stopTyping: (chatId, options) => setState('DELETE', 'typing', chatId, options),
    startRecording: (chatId, options) => setState('PUT', 'recording', chatId, options),
    stopRecording: (chatId, options) => setState('DELETE', 'recording', chatId, options),
    async markAsRead(chatId, options) {
      await transport.request({ method: 'POST', path: chatPath(chatId, '/read') }, options);
    },
    async delete(chatId, options) {
      await transport.request({ method: 'DELETE', path: chatPath(chatId) }, options);
    },
    whileTyping: (chatId, task) => whileState('typing', chatId, task),
    whileRecording: (chatId, task) => whileState('recording', chatId, task),
  };
}
