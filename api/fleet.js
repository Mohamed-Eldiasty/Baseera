/**
 * BASEERA Fleet API
 * Traccar Integration
 *
 * Required Vercel Environment Variables:
 * TRACCAR_URL
 * TRACCAR_ADMIN_USER
 * TRACCAR_ADMIN_PASS
 * DASHBOARD_KEY
 *
 * Optional:
 * TRACCAR_TOKEN
 *
 * Supported actions:
 * devices, route, trips, stops, summary, events
 *
 * IMPORTANT:
 * This API is intended for controlled internal testing.
 * Production multi-tenant access requires proper user
 * authentication and server-side tenant authorization.
 */

import { sameSecret } from "./_lib.js";
import { simFrom, engineFrom, signalsFrom, faultsFrom, connectionOf } from "./_tracking.js";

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


// ==========================================
// CONFIGURATION
// ==========================================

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
  } else if (TRACCAR_ADMIN_USER && TRACCAR_ADMIN_PASS) {
    authorization =
      "Basic " +
      Buffer.from(
        TRACCAR_ADMIN_USER + ":" + TRACCAR_ADMIN_PASS
      ).toString("base64");
  }

  return {
    url,
    authorization,
    dashboardKey: DASHBOARD_KEY || "",
    configured: Boolean(
      url && authorization && DASHBOARD_KEY
    )
  };
}


// ==========================================
// HELPERS
// ==========================================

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


// ==========================================
// TRACCAR API REQUEST
// ==========================================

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
        "Tracking server HTTP " + response.status
      );

      error.status = response.status;
      throw error;
    }

    return await response.json();

  } finally {
    clearTimeout(timer);
  }
}


// ==========================================
// NORMALIZE DEVICE DATA
// ==========================================

function normalizeDevice(device, position) {
  const p = position || {};
  const a = getAttributes(p);

  const speed = numberOrNull(p.speed);
  // Analog input 1 in mV: io9, or adc1 in volts once a device model is set in Traccar (review finding 41)
  const io9 = numberOrNull(a.io9) ?? (numberOrNull(a.adc1) === null ? null : Math.round(numberOrNull(a.adc1) * 1000));

  const odometer = numberOrNull(a.odometer);
  const hours = numberOrNull(a.hours);

  return {
    // Device information
    id: device.id,
    deviceId: device.id,
    name: device.name || "Unknown Device",
    imei: device.uniqueId || null,
    status: device.status || "unknown",
    lastUpdate: device.lastUpdate || null,
    category: device.category || null,
    model: device.model || null,
    phone: device.phone || null,
    sim: simFrom(device),
    // Which signal follows the key, as set on the device in Baseera (see engineFrom in api/_tracking.js)
    engine: engineFrom(device),

    // GPS information
    lat: p.latitude ?? null,
    lon: p.longitude ?? null,
    latitude: p.latitude ?? null,
    longitude: p.longitude ?? null,
    altitude: p.altitude ?? null,

    speedKmh:
      speed !== null
        ? roundOrNull(speed * 1.852)
        : null,

    course: p.course ?? null,
    fixTime: p.fixTime ?? null,
    deviceTime: p.deviceTime ?? null,
    serverTime: p.serverTime ?? null,
    valid: p.valid ?? null,
    address: p.address ?? null,
    accuracy: numberOrNull(p.accuracy),

    // GPS satellites
    sat: numberOrNull(a.sat),

    // Vehicle status
    ignition: a.ignition ?? null,
    motion: a.motion ?? null,

    // Electrical information
    power: numberOrNull(a.power),
    battery: numberOrNull(a.battery),

    // Fuel and signal
    fuel: numberOrNull(a.fuel),
    // Traccar 6.11+ sends the tank level in percent as fuelLevel and litres as fuel (review finding 8)
    fuelLevel: numberOrNull(a.fuelLevel),
    fuelLitres: numberOrNull(a.fuel),
    rssi: numberOrNull(a.rssi),

    // Driver
    driver: a.driverUniqueId ?? null,

    // Digital inputs
    in1: a.in1 ?? null,
    in2: a.in2 ?? null,
    in3: a.in3 ?? null,

    // Digital outputs
    out1: a.out1 ?? null,
    out2: a.out2 ?? null,
    out3: a.out3 ?? null,

    // Analog Input 1
    io9: io9,
    sensorRaw: io9,

    /*
     * Teltonika AVL ID 9:
     * Analog Input 1.
     *
     * Voltage conversion assumes io9 is in mV.
     * Confirm the device configuration and sensor
     * specifications before relying on this value.
     */

    sensorVoltage:
      io9 !== null
        ? roundOrNull(io9 / 1000, 3)
        : null,

    sensorVoltageUnit: "V",
    sensorCalibrated: false,

    // Weight requires calibration
    weightKg: null,
    weightTons: null,

    // Additional Teltonika I/O
    io24: numberOrNull(a.io24),
    io85: numberOrNull(a.io85),
    io87: numberOrNull(a.io87),
    io89: numberOrNull(a.io89),
    io105: numberOrNull(a.io105),
    io115: numberOrNull(a.io115),
    io248: numberOrNull(a.io248),

    // Distance
    // The device's own odometer only. Traccar's totalDistance is added up from GPS points on this server and a jump
    // (a first fix at 0,0) can put thousands of km into it, so it is never shown as the odometer.
    odometerKm:
      odometer !== null
        ? roundOrNull(odometer / 1000)
        : null,

    // Operating hours
    hours:
      hours !== null
        ? roundOrNull(hours / 3600000)
        : null,

    // Engine signals, fault codes and connection, read the same way as for an account signed in (api/_tracking.js)
    signals: signalsFrom(a, p.fixTime ?? null),
    faults: faultsFrom(a),
    connection: connectionOf(device),

    // Preserve raw Traccar attributes
    attributes: a
  };
}


// ==========================================
// VALIDATION
// ==========================================

function validateDeviceIds(value) {
  const ids = (value || "")
    .split(",")
    .map(id => id.trim())
    .filter(Boolean);

  if (
    ids.length === 0 ||
    ids.length > MAX_DEVICES
  ) {
    return null;
  }

  if (
    ids.some(id => !/^\d{1,10}$/.test(id))
  ) {
    return null;
  }

  return ids;
}

function validateDateRange(fromValue, toValue) {
  if (!fromValue || !toValue) return null;

  const from = new Date(fromValue);
  const to = new Date(toValue);

  if (
    Number.isNaN(from.getTime()) ||
    Number.isNaN(to.getTime())
  ) {
    return null;
  }

  const duration = to.getTime() - from.getTime();

  if (
    duration <= 0 ||
    duration > MAX_DAYS * 86400000
  ) {
    return null;
  }

  return { from, to };
}


// ==========================================
// MAIN API HANDLER
// ==========================================

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  // Allow GET only
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");

    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const config = getConfig();

  // Check environment variables
  if (!config.configured) {
    return res.status(500).json({
      error: "Server not configured"
    });
  }

  // Check dashboard access key
  const suppliedKey = req.headers["x-dashboard-key"];

  // Compared in constant time, so the key cannot be guessed from response times
  if (!sameSecret(suppliedKey, config.dashboardKey)) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  // Parse URL
  let requestUrl;

  try {
    requestUrl = new URL(
      req.url,
      "http://localhost"
    );
  } catch {
    return res.status(400).json({
      error: "Invalid request URL"
    });
  }

  const q = requestUrl.searchParams;
  const action = q.get("action") || "devices";

  try {
    // ======================================
    // LIVE DEVICES
    // ======================================

    if (action === "devices") {
      const [devices, positions] = await Promise.all([
        traccarGet(config, "/devices"),
        traccarGet(config, "/positions")
      ]);

      if (
        !Array.isArray(devices) ||
        !Array.isArray(positions)
      ) {
        return res.status(502).json({
          error: "Invalid tracking server response"
        });
      }

      const positionsByDevice = new Map();

      for (const position of positions) {
        if (
          position &&
          position.deviceId != null
        ) {
          positionsByDevice.set(
            position.deviceId,
            position
          );
        }
      }

      const units = devices.map(device => {
        const position =
          positionsByDevice.get(device.id) || null;

        return normalizeDevice(device, position);
      });

      return res.status(200).json({
        updated: new Date().toISOString(),
        source: "traccar",
        count: units.length,
        units
      });
    }

    // ======================================
    // REPORT ACTION VALIDATION
    // ======================================

    if (
      !Object.prototype.hasOwnProperty.call(
        REPORTS,
        action
      )
    ) {
      return res.status(400).json({
        error: "Unknown action"
      });
    }

    // Validate device IDs
    const ids = validateDeviceIds(
      q.get("deviceId")
    );

    if (!ids) {
      return res.status(400).json({
        error: "Invalid deviceId"
      });
    }

    // Validate dates
    const range = validateDateRange(
      q.get("from"),
      q.get("to")
    );

    if (!range) {
      return res.status(400).json({
        error: "Invalid date range"
      });
    }

    // Route requires exactly one device
    if (
      action === "route" &&
      ids.length !== 1
    ) {
      return res.status(400).json({
        error: "Route requires one deviceId"
      });
    }

    // ======================================
    // BUILD REPORT QUERY
    // ======================================

    const params = new URLSearchParams();

    for (const id of ids) {
      params.append("deviceId", id);
    }

    params.set(
      "from",
      range.from.toISOString()
    );

    params.set(
      "to",
      range.to.toISOString()
    );

    // One row per vehicle per day (the dashboard's last 7 days)
    if (action === "summary" && q.get("daily") === "true") {
      params.set("daily", "true");
    }

    // Event type filter
    if (action === "events") {
      const eventType = q.get("eventType");

      if (eventType) {
        if (!/^[a-zA-Z]{1,40}$/.test(eventType)) {
          return res.status(400).json({
            error: "Invalid eventType"
          });
        }

        params.set("type", eventType);
      }
    }

    // ======================================
    // FETCH REPORT
    // ======================================

    const data = await traccarGet(
      config,
      `/reports/${REPORTS[action]}?${params.toString()}`
    );

    // ======================================
    // ROUTE NORMALIZATION
    // ======================================

    if (action === "route") {
      if (!Array.isArray(data)) {
        return res.status(502).json({
          error: "Invalid route response"
        });
      }

      // Thinned evenly to MAX_ROUTE_POINTS, first and last kept, and the reply says so (it used to stop at the first
      // MAX_ROUTE_POINTS without saying, which cut off the end of a busy period)
      const step = Math.max(1, Math.ceil(data.length / MAX_ROUTE_POINTS));
      const points = data
        .filter((position, i) => i % step === 0 || i === data.length - 1)
        .map(position => {
          const attributes = getAttributes(position);

          return {
            time: position.fixTime ?? null,
            // when the device sent the record (a record with no GPS fix carries an older fix time)
            sent: position.deviceTime ?? null,
            lat: position.latitude ?? null,
            lon: position.longitude ?? null,
            course: position.course ?? null,

            speedKmh:
              position.speed != null
                ? roundOrNull(position.speed * 1.852)
                : null,

            valid: position.valid ?? null,
            ignition: attributes.ignition ?? null,
            // the key on input 1 and the external volts, for idle against stopped (Dec 31)
            in1: [true, 1, "1", "true"].includes(attributes.in1) ? true : [false, 0, "0", "false"].includes(attributes.in1) ? false : null,
            power: numberOrNull(attributes.power),
            io9: numberOrNull(attributes.io9) ?? (numberOrNull(attributes.adc1) === null ? null : Math.round(numberOrNull(attributes.adc1) * 1000))
          };
        });

      return res.status(200).json({
        count: points.length,
        total: data.length,
        thinned: step > 1,
        points
      });
    }

    // ======================================
    // OTHER REPORTS
    // ======================================

    return res.status(200).json(data);

  } catch (error) {
    console.error(
      "Trackstations Fleet API error:",
      error.message
    );

    // Traccar authentication error
    if (
      error.status === 401 ||
      error.status === 403
    ) {
      return res.status(502).json({
        error: "Tracking server authentication failed"
      });
    }

    // Timeout
    if (error.name === "AbortError") {
      return res.status(504).json({
        error: "Tracking server request timeout"
      });
    }

    // General error
    return res.status(502).json({
      error: "Cannot reach the tracking server"
    });
  }
}
