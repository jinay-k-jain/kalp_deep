// ============================================================================
// CONFIGURATION:
// Real values live in `config.js` (gitignored). See `config.example.js`.
// You can also paste your published Google Sheet CSV link directly below
// if deploying without `config.js`.
// ============================================================================
const APP_CFG = window.APP_CONFIG || {};
const GOOGLE_SHEET_CSV_URL =
  APP_CFG.GOOGLE_SHEET_CSV_URL || "YOUR_PUBLISHED_GOOGLE_SHEET_CSV_LINK";

// Fallback default values (used if offline or before Google Sheet URL is set)
const DEFAULT_RATES = {
  silver: Number(APP_CFG.DEFAULT_RATE) || 95,
  gold: Number(APP_CFG.DEFAULT_GOLD_RATE) || 7500,
};
const DEFAULT_WHATSAPP = String(APP_CFG.DEFAULT_WHATSAPP || "919876543210");
const DEFAULT_ANNOUNCEMENT = String(APP_CFG.DEFAULT_ANNOUNCEMENT || "");

// Cache settings (15 minutes)
const CACHE_KEY = "silver_app_live_data_v2"; // v2: silver + gold rates
const CACHE_TTL_MS = 15 * 60 * 1000;

// Application state
// Metals in the order they appear in the sheet / page. Key = radio value + element id part.
const METALS = ["silver", "gold"];

// Application state (metal and plan are read from the checked radios on load)
const state = {
  rates: { ...DEFAULT_RATES },
  whatsapp: DEFAULT_WHATSAPP,
  announcement: DEFAULT_ANNOUNCEMENT,
  metal: "silver", // "silver" | "gold"
  plan: "Monthly", // "Monthly" | "One-Time"
  amount: 0,
};

// DOM Elements
const elAnnouncementBanner = document.getElementById("announcement-banner");
const elAnnouncementText = document.getElementById("announcement-text");
const elRates = Object.fromEntries(
  METALS.map((m) => [
    m,
    {
      perGram: document.getElementById(`rate-${m}`),
      per10g: document.getElementById(`rate-${m}-10g`),
    },
  ])
);
const elCalc = document.getElementById("calc");
const elRateLoadingPulse = document.getElementById("rate-loading-pulse");
const elCalcRateNote = document.getElementById("calc-rate-note");
const elAmountInput = document.getElementById("amount-input");
const elCalculatedWeight = document.getElementById("calculated-weight");
const elCustomerName = document.getElementById("customer-name");
const elCustomerPhone = document.getElementById("customer-phone");
const elPresetBtns = document.querySelectorAll(".preset-btn");
const elWhatsappCta = document.getElementById("whatsapp-cta");

// ============================================================================
// CSV PARSING & GOOGLE SHEETS SYNC (Stale-While-Revalidate)
// ============================================================================

/**
 * Parse a single CSV line, respecting quoted values that may contain commas.
 */
function parseCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

function sanitizeText(str, maxLen = 200) {
  return String(str || "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .slice(0, maxLen);
}

function normalizeWhatsapp(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length > 10 && digits.length <= 15) return digits;
  return "";
}

/**
 * Parse 2-row CSV (Row 1: headers, Row 2: values).
 */
function parseSheetCsv(csvText) {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) return null;

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const values = parseCsvLine(lines[1]);

  const idxWhatsapp = headers.indexOf("whatsapp_number");
  const idxAnnouncement = headers.indexOf("announcement");

  // `<metal>_rate` column (silver_rate, gold_rate); falls back to the default if missing/invalid.
  const readRate = (metal) => {
    const idx = headers.indexOf(`${metal}_rate`);
    const raw = idx !== -1 ? parseFloat(String(values[idx] || "").replace(/[^0-9.]/g, "")) : NaN;
    return Number.isFinite(raw) && raw > 0 && raw <= 1000000 ? raw : DEFAULT_RATES[metal];
  };

  const normalizedWhatsapp = idxWhatsapp !== -1 ? normalizeWhatsapp(values[idxWhatsapp]) : "";
  const rawAnnouncement = idxAnnouncement !== -1 ? sanitizeText(values[idxAnnouncement], 240) : "";

  return {
    rates: Object.fromEntries(METALS.map((m) => [m, readRate(m)])),
    whatsapp: normalizedWhatsapp || normalizeWhatsapp(DEFAULT_WHATSAPP) || DEFAULT_WHATSAPP,
    announcement: rawAnnouncement,
  };
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.timestamp !== "number") return null;
    if (Date.now() - parsed.timestamp > CACHE_TTL_MS) {
      localStorage.removeItem(CACHE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(data) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        ...data,
        timestamp: Date.now(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function applyLiveData(data) {
  state.rates = { ...data.rates };
  state.whatsapp = data.whatsapp;
  state.announcement = data.announcement;

  // Update rate display
  METALS.forEach((m) => {
    elRates[m].perGram.textContent = formatNumber(state.rates[m]);
    elRates[m].per10g.textContent = formatNumber(state.rates[m] * 10);
  });

  // Update optional announcement banner
  if (state.announcement && state.announcement.trim().length > 0) {
    elAnnouncementText.textContent = state.announcement.trim();
    elAnnouncementBanner.classList.remove("hidden");
  } else {
    elAnnouncementBanner.classList.add("hidden");
  }

  updateCalculator();
}

async function syncGoogleSheet() {
  const isUrlConfigured =
    GOOGLE_SHEET_CSV_URL &&
    GOOGLE_SHEET_CSV_URL !== "YOUR_PUBLISHED_GOOGLE_SHEET_CSV_LINK" &&
    GOOGLE_SHEET_CSV_URL.startsWith("https://");

  const cached = readCache();
  const hasCache = Boolean(cached);

  // 1. Stale-while-revalidate: render cached data immediately if available
  if (hasCache) {
    applyLiveData(cached);
  } else {
    // Render defaults immediately, show subtle pulse only on brand-new visit
    applyLiveData({
      rates: DEFAULT_RATES,
      whatsapp: DEFAULT_WHATSAPP,
      announcement: DEFAULT_ANNOUNCEMENT,
    });
    if (isUrlConfigured) {
      elRateLoadingPulse.classList.remove("hidden");
    }
  }

  if (!isUrlConfigured) {
    return;
  }

  // 2. Fetch fresh CSV in background (always cache-busted)
  try {
    const separator = GOOGLE_SHEET_CSV_URL.includes("?") ? "&" : "?";
    const freshUrl = `${GOOGLE_SHEET_CSV_URL}${separator}t=${Date.now()}`;
    const response = await fetch(freshUrl, { cache: "no-store" });
    if (!response.ok) throw new Error("Network response was not ok");

    const csvText = await response.text();
    const freshData = parseSheetCsv(csvText);

    if (freshData) {
      writeCache(freshData);
      const changed =
        !cached ||
        METALS.some((m) => cached.rates[m] !== freshData.rates[m]) ||
        cached.whatsapp !== freshData.whatsapp ||
        cached.announcement !== freshData.announcement;

      if (changed || !hasCache) {
        applyLiveData(freshData);
      }
    }
  } catch {
    // Silent fallback: keep cached or default values
  } finally {
    elRateLoadingPulse.classList.add("hidden");
  }
}

// ============================================================================
// CALCULATOR & UI INTERACTIONS
// ============================================================================

function formatNumber(num) {
  return Number(num).toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  });
}

function currentRate() {
  return state.rates[state.metal];
}

function updateCalculator() {
  const rate = currentRate();
  elCalcRateNote.textContent = formatNumber(rate);

  const amount = parseFloat(elAmountInput.value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000 || rate <= 0) {
    state.amount = 0;
    elCalculatedWeight.textContent = "0.000";
    return;
  }

  state.amount = amount;
  elCalculatedWeight.textContent = (amount / rate).toFixed(3);
}

/**
 * Native radio group: calls onChange with the initially checked value, then on every change.
 * The HTML `checked` attribute is the single source of the default.
 */
function bindRadioGroup(name, onChange) {
  const radios = document.querySelectorAll(`input[name="${name}"]`);
  radios.forEach((r) => r.addEventListener("change", () => onChange(r.value)));
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  if (checked) onChange(checked.value);
}

function setMetal(metal) {
  state.metal = metal;
  elCalc.dataset.metal = metal;
  updateCalculator();
}

function highlightPresetButton(selectedAmount) {
  elPresetBtns.forEach((btn) => {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.amount) === selectedAmount));
  });
}

function openWhatsAppBooking() {
  const amount = state.amount > 0 ? state.amount : 0;
  if (amount <= 0) {
    elAmountInput.focus();
    return;
  }

  const rate = currentRate();
  const weight = (amount / rate).toFixed(3);
  const name = sanitizeText(elCustomerName.value, 100);
  const phone = sanitizeText(elCustomerPhone.value, 15).replace(/[^0-9+\-\s]/g, "");

  let message = `Namaste! I want to book ${state.metal}. Plan: ${state.plan} | Amount: ₹${formatNumber(amount)} | Rate: ₹${formatNumber(rate)}/g | Weight: ${weight}g.`;

  if (name) {
    message += ` Name: ${name}`;
  }
  if (phone) {
    message += ` | Phone: ${phone}`;
  }

  const waNumber = normalizeWhatsapp(state.whatsapp) || state.whatsapp;
  const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`;
  window.open(waUrl, "_blank", "noopener,noreferrer");
}

// Event Listeners
bindRadioGroup("metal", setMetal);
bindRadioGroup("plan", (plan) => (state.plan = plan));

elAmountInput.addEventListener("input", () => {
  const val = Number(elAmountInput.value);
  highlightPresetButton(val);
  updateCalculator();
});

elPresetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const amount = Number(btn.dataset.amount);
    elAmountInput.value = amount;
    highlightPresetButton(amount);
    updateCalculator();
  });
});

elWhatsappCta.addEventListener("click", openWhatsAppBooking);

// Initialize on page load
highlightPresetButton(Number(elAmountInput.value));
syncGoogleSheet();
