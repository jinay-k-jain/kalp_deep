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
const DEFAULT_RATE = Number(APP_CFG.DEFAULT_RATE) || 95;
const DEFAULT_WHATSAPP = String(APP_CFG.DEFAULT_WHATSAPP || "919876543210");
const DEFAULT_ANNOUNCEMENT = String(APP_CFG.DEFAULT_ANNOUNCEMENT || "");

// Cache settings (15 minutes)
const CACHE_KEY = "silver_app_live_data_v1";
const CACHE_TTL_MS = 15 * 60 * 1000;

// Application state
const state = {
  rate: DEFAULT_RATE,
  whatsapp: DEFAULT_WHATSAPP,
  announcement: DEFAULT_ANNOUNCEMENT,
  plan: "Monthly", // "Monthly" | "One-Time"
  amount: 2000,
};

// DOM Elements
const elAnnouncementBanner = document.getElementById("announcement-banner");
const elAnnouncementText = document.getElementById("announcement-text");
const elRatePerGram = document.getElementById("rate-per-gram");
const elRatePer10g = document.getElementById("rate-per-10g");
const elRateLoadingPulse = document.getElementById("rate-loading-pulse");
const elCalcRateNote = document.getElementById("calc-rate-note");
const elAmountInput = document.getElementById("amount-input");
const elCalculatedWeight = document.getElementById("calculated-weight");
const elCustomerName = document.getElementById("customer-name");
const elCustomerPhone = document.getElementById("customer-phone");
const elBtnMonthly = document.getElementById("btn-plan-monthly");
const elBtnOneTime = document.getElementById("btn-plan-onetime");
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

  const idxRate = headers.indexOf("silver_rate");
  const idxWhatsapp = headers.indexOf("whatsapp_number");
  const idxAnnouncement = headers.indexOf("announcement");

  const rawRate = idxRate !== -1 ? parseFloat(values[idxRate].replace(/[^0-9.]/g, "")) : NaN;
  const normalizedWhatsapp = idxWhatsapp !== -1 ? normalizeWhatsapp(values[idxWhatsapp]) : "";
  const rawAnnouncement = idxAnnouncement !== -1 ? sanitizeText(values[idxAnnouncement], 240) : "";

  return {
    rate: Number.isFinite(rawRate) && rawRate > 0 && rawRate <= 1000000 ? rawRate : DEFAULT_RATE,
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
  state.rate = data.rate;
  state.whatsapp = data.whatsapp;
  state.announcement = data.announcement;

  // Update rate display
  elRatePerGram.textContent = formatNumber(state.rate);
  elRatePer10g.textContent = formatNumber(state.rate * 10);
  elCalcRateNote.textContent = formatNumber(state.rate);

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
      rate: DEFAULT_RATE,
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
        cached.rate !== freshData.rate ||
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

function updateCalculator() {
  const amount = parseFloat(elAmountInput.value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000 || state.rate <= 0) {
    state.amount = 0;
    elCalculatedWeight.textContent = "0.000";
    return;
  }

  state.amount = amount;
  const weight = amount / state.rate;
  elCalculatedWeight.textContent = weight.toFixed(3);
}

function setPlan(plan) {
  state.plan = plan;
  if (plan === "Monthly") {
    elBtnMonthly.className =
      "plan-btn py-3 px-2 rounded-lg text-sm font-bold transition-all bg-white text-navy-900 shadow-sm border border-silver-200";
    elBtnOneTime.className =
      "plan-btn py-3 px-2 rounded-lg text-sm font-bold transition-all text-navy-700 hover:text-navy-900";
  } else {
    elBtnOneTime.className =
      "plan-btn py-3 px-2 rounded-lg text-sm font-bold transition-all bg-white text-navy-900 shadow-sm border border-silver-200";
    elBtnMonthly.className =
      "plan-btn py-3 px-2 rounded-lg text-sm font-bold transition-all text-navy-700 hover:text-navy-900";
  }
}

function highlightPresetButton(selectedAmount) {
  elPresetBtns.forEach((btn) => {
    const btnAmount = Number(btn.dataset.amount);
    if (btnAmount === selectedAmount) {
      btn.className =
        "preset-btn py-2.5 rounded-lg text-xs sm:text-sm font-bold border-2 border-navy-900 bg-navy-900 text-white active:scale-95 transition";
    } else {
      btn.className =
        "preset-btn py-2.5 rounded-lg text-xs sm:text-sm font-bold border border-silver-300 bg-white text-navy-800 hover:bg-silver-100 active:scale-95 transition";
    }
  });
}

function openWhatsAppBooking() {
  const amount = state.amount > 0 ? state.amount : 0;
  if (amount <= 0) {
    elAmountInput.focus();
    return;
  }

  const weight = (amount / state.rate).toFixed(3);
  const name = sanitizeText(elCustomerName.value, 100);
  const phone = sanitizeText(elCustomerPhone.value, 15).replace(/[^0-9+\-\s]/g, "");

  let message = `Namaste! I want to book silver. Plan: ${state.plan} | Amount: ₹${formatNumber(amount)} | Rate: ₹${formatNumber(state.rate)}/g | Weight: ${weight}g.`;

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
elBtnMonthly.addEventListener("click", () => setPlan("Monthly"));
elBtnOneTime.addEventListener("click", () => setPlan("One-Time"));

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
syncGoogleSheet();
