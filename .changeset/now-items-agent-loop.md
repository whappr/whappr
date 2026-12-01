---
"@whappr/gateway": patch
"@whappr/protocol": patch
"@whappr/client": patch
---

feat: outbound mentions and chat history

- `POST /api/messages` takes `mentions` (participant ids, each written in `text` as `@user`).
  `mentionToken(id)`, in `@whappr/protocol` and `@whappr/client`, builds the `@user` token.
- New `GET /api/chats/:chatId/messages?limit=` (`client.chats.listMessages`) returns the chat's latest
  messages, oldest first.
- Docs: `DELETE /api/messages/:id` tries to delete for everyone, and deletes for the paired account only
  when WhatsApp doesn't allow that.
