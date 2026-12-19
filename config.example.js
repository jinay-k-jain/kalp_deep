// ============================================================================
// LOCAL CONFIGURATION TEMPLATE
// 1. Copy this file to `config.js` (which is gitignored and never pushed).
// 2. Paste your published Google Sheet CSV link and WhatsApp number below.
//
// How to get the Google Sheet CSV link:
// - Row 1 headers: silver_rate | gold_rate | whatsapp_number | announcement
// - Row 2 values:  98          | 7500      | 919876543210    | Today's Special Rate
// - File -> Share -> Publish to web -> Comma-separated values (.csv)
// ============================================================================
window.APP_CONFIG = {
  GOOGLE_SHEET_CSV_URL: "YOUR_PUBLISHED_GOOGLE_SHEET_CSV_LINK",
  DEFAULT_RATE: 95, // silver, per gram
  DEFAULT_GOLD_RATE: 7500, // gold, per gram
  DEFAULT_WHATSAPP: "919876543210",
  DEFAULT_ANNOUNCEMENT: "",
};
