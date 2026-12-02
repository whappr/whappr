---
"@whappr/gateway": patch
"@whappr/protocol": patch
"@whappr/client": patch
---

feat: message statuses, contact lookup, pairing codes, locations, contact cards and call declining

- New `message.status` webhook event: a message the account sent was `delivered`, `read`, `played` or
  `failed`. It's on by default: exclude it with `FILTER_EVENT_TYPES` if you don't want it.
- New `GET /api/contacts/:id` (`client.contacts.get`): a contact's profile by id or phone number, and
  `CONTACT_NOT_FOUND` for a number that isn't on WhatsApp.
- New `PAIRING_PHONE_NUMBER`: pair by code instead of QR. `GET /api/session` gains the `awaiting_code`
  status and a `code` field, and the pairing page shows the code.
- `POST /api/messages` sends a `location` or a `contact` card (one vCard).
- New `PUT`/`DELETE /api/chats/:chatId/recording` (`client.chats.startRecording`, `stopRecording`,
  `whileRecording`) show "recording audio…".
- **Behaviour change:** incoming calls are now declined automatically. Nothing is sent to the webhook.
