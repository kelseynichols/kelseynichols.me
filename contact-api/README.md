# Contact form → email (Resend)

The site is static (GitHub Pages), so it can't hold the Resend API key. The
contact form posts to this small function instead; the function holds the
key and sends the email through Resend. Your email address never appears in
the site's code.

```
form on kelseynichols.me  →  POST /api/contact (Vercel)  →  Resend  →  your inbox
```

Status: **live** at `https://kelseynicholsme.vercel.app/api/contact` (Vercel
project root directory: `contact-api`). Messages go to the inbox set in Vercel (CONTACT_TO).

## What it does

- Accepts `{ name, email, phone, message }` as JSON from kelseynichols.me only.
- Requires a message and a valid email; caps field lengths.
- Drops bot submissions that fill the hidden `company` field (spam trap).
- Emails you with **Reply-To set to the visitor**, so hitting Reply answers them.

## Setup (one time)

1. **Resend account** at resend.com (free tier: 100 emails/day).
2. **Verify your domain** in Resend → Domains → add `kelseynichols.me`, then add
   the DNS records it shows at your domain registrar. This is what lets mail
   come *from* `@kelseynichols.me` and not land in spam.
3. **API key**: Resend → API Keys → create one with "Sending access".
4. **Deploy this folder to Vercel** as its own project (root directory:
   `contact-api`). In the project's Settings → Environment Variables add:

   | Name | Value |
   |---|---|
   | `RESEND_API_KEY` | the key from step 3 |
   | `CONTACT_TO` | the inbox that should receive messages |
   | `CONTACT_FROM` | `kelseynichols.me <hello@kelseynichols.me>` (any address on the verified domain) |
   | `ALLOWED_ORIGINS` | optional: `http://localhost:8123` to test from the local preview |

5. **Point the site at it**: in `script.js`, set
   `CONTACT_ENDPOINT = "https://<your-vercel-project>.vercel.app/api/contact"`.
   Push.
6. **Test**: send yourself a message from the live Contact page.

The key lives only in Vercel's environment variables. Never commit it.

## Later, if spam gets through

- Add Cloudflare Turnstile or hCaptcha to the form and verify it here.
- Add rate limiting (e.g. Vercel's firewall rules) per IP.
