/**
 * BASEERA - Fleet API
 * Traccar Integration
 *
 * Required Environment Variables:
 *
 * TRACCAR_URL
 * TRACCAR_ADMIN_USER
 * TRACCAR_ADMIN_PASS
 * DASHBOARD_KEY
 *
 * Optional:
 * TRACCAR_TOKEN
 *
 * Supported Actions:
 *
 * devices
 * route
 * trips
 * stops
 * summary
 * events
 *
 * Security:
 * Read-only API
 * Dashboard key authentication
 * Server-side Traccar credentials
 */

const REPORTS = {
  route: "route",
  trips: "trips",
  stops: "stops",
  summary: "summary",
  events: "events"
};

const MAX_DAYS = 31;
const MAX_DEVICES = 50;
const MAX_ROUTE_POINTS = 20000;
const REQUEST_TIMEOUT = 15000;


// ========================================
// CONFIGURATION
// ========================================

function getConfig() {

  const {
    TRACCAR_URL,
    TRACCAR_TOKEN,
    TRACCAR_ADMIN_USER,
    TRACCAR_ADMIN_PASS,
    DASHBOARD_KEY
  } = process.env;

  const url = (TRACCAR_URL || "")
    .trim()
    .replace(/\/+$/, "");

  let authorization = "";

  if (TRACCAR_TOKEN) {

    authorization = "Bearer " + TRACCAR_TOKEN;

  } else if (
    TRACCAR_ADMIN_USER &&
    TRACCAR_ADMIN_PASS
  ) {

    const credentials = Buffer.from(
      TRACCAR_ADMIN_USER + ":" + TRACCAR_ADMIN_PASS
    ).toString("base64");

    authorization = "Basic " + credentials;
  }

  return {
    url,
    authorization,
    dashboardKey: DASHBOARD_KEY || "",
    configured: Boolean(
      url &&
      authorization &&
      DASHBOARD_KEY
    )
  };
}


// ========================================
// HELPERS
// ========================================

function numberOrNull(value) {

  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const n = Number(value);

  return Number.isFinite(n) ? n : null;
}


function roundOrNull(value, digits = 2) {

  const n = numberOrNull(value);

  if (n === null) return null;

  const factor = Math.pow(10, digits);

  return Math.round(n * factor) / factor;
}


function getAttributes(position) {

  if (
    !position ||
    !position.attributes ||
    typeof position.attributes !== "object" ||
    Array.isArray(position.attributes)
  ) {
    return {};
  }

  return position.attributes;
}


// ========================================
// TRACCAR REQUEST
// ========================================

async function traccarGet(config, path) {

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT
  );

  try {

    const response = await fetch(
      config.url + "/api" + path,
      {
        method: "GET",
        headers: {
          Authorization: config.authorization,
          Accept: "application/json"
        },
        signal: controller.signal
      }
    );

    if (!response.ok) {

      const error = new Error(
        "Traccar HTTP " + response.status
      );

      error.status = response.status;

      throw error;
    }

    return await response.json();

  } finally {

    clearTimeout(timer);
  }
}


// ========================================
// DEVICE NORMALIZATION
// ========================================

function normalizeDevice(device, position) {

  const p = position || {};
  const a = getAttributes(p);

  const speed = numberOrNull(p.speed);

  const io9 = numberOrNull(a.io9);

  const odometer = numberOrNull(a.odometer);

  const totalDistance = numberOrNull(
    a.totalDistance
