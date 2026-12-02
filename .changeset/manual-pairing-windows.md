---
"@whappr/gateway": patch
"@whappr/protocol": patch
"@whappr/client": patch
---

feat: manual, time-boxed pairing with a pairing-code cooldown

- **Behaviour change:** pairing codes are no longer requested on start, on restart, or every 3 minutes.
  The gateway waits in the new `pairing_required` status until `POST /api/session/pair`
  (`client.session.pair()`, the *Send pairing code* button) sends one. After the third code, it waits
  10, 30 and then 60 minutes between codes (`PAIRING_COOLDOWN`, `pairing.retryAt`), so WhatsApp doesn't
  lock the number out with `429 rate-overlimit`.
- **Behaviour change:** the gateway shows a QR code for one batch (about 160 seconds), then stops
  WhatsApp Web until `POST /api/session/pair`, instead of refreshing it forever. The pairing page calls it
  by itself while open, so the QR code there still refreshes automatically.
- `GET /api/session` gains `pairing: { method, expiresAt, retryAt }`, and the pairing page shows a
  countdown.
