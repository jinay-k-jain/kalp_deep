# Silver Savings & Booking Web App

A mobile-first, single-page web application for silver accumulation and WhatsApp booking, powered by a live Google Sheet CSV backend.

## Quick Setup

1. **Configure your Google Sheet & WhatsApp number:**
   Copy `config.example.js` to `config.js` (which is gitignored and never committed):
   ```bash
   cp config.example.js config.js
   ```
   Edit `config.js` with your published Google Sheet CSV URL and WhatsApp number.

2. **Google Sheet format (Row 1 headers, Row 2 values):**
   | `silver_rate` | `gold_rate` | `whatsapp_number` | `announcement` |
   | --- | --- | --- | --- |
   | `98` | `7500` | `919876543210` | `Today's Special Rate` |

   Both rates are per gram in INR. Column order doesn't matter; the app finds columns by header name.

   Publish via **File → Share → Publish to web → Comma-separated values (.csv)**.

3. **Run / Deploy:**
   Open `index.html` in a browser or deploy the folder to Netlify, Cloudflare Pages, Vercel, or GitHub Pages.

## Security & Production Hardening

- **Secrets / Config Isolation:** `config.js` is excluded via `.gitignore`; only `config.example.js` with placeholder values is tracked in Git.
- **Content Security Policy (CSP):** Restricts network requests (`connect-src`) to `https://docs.google.com` and `https://*.googleusercontent.com`, disables plugins (`object-src 'none'`), and enforces HTTPS (`upgrade-insecure-requests`).
- **XSS Protection:** All dynamic values (rates, announcements, calculated weights) are rendered via `textContent` rather than `innerHTML`.
- **Input & Data Validation:** Enforces `https://` for the Google Sheet URL, bounds-checks numeric rates and amounts, strips control characters, and normalizes WhatsApp numbers to digits only.
- **Safe External Navigation:** Opens WhatsApp with `noopener,noreferrer` and sets `Referrer-Policy: strict-origin-when-cross-origin`.
- **HTTP Security Headers:** `_headers` configures `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and `Strict-Transport-Security` for static hosts (Netlify / Cloudflare Pages).
