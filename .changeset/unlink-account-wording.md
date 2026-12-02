---
"@whappr/gateway": patch
---

fix(web): stop the page's Lock button being mistaken for the WhatsApp logout

- The header **Lock** button is gone. The secret lives in `sessionStorage`, so closing the tab already
  forgets it.
- **Log out** is now **Unlink account**, so it no longer reads like signing out of the page.
- The secret prompt reads *Enter your secret key* / *Continue* instead of *Gateway locked* / *Unlock*,
  since the gateway keeps running while the page asks for the key.
