/**
 * BASEERA - Fleet API
 *
 * Secure read-only Traccar integration.
 *
 * Required Vercel Environment Variables:
 *
 * TRACCAR_URL
 * TRACCAR_ADMIN_USER
 * TRACCAR_ADMIN_PASS
 * DASHBOARD_KEY
 *
 * Optional:
 * TRACCAR_TOKEN
 *
 * Supported actions:
 *
 * /api/fleet?action=devices
 * /api/fleet?action=route
 * /api/fleet?action=trips
 * /api/fleet?action=stops
 * /api/fleet?action=summary
 * /api/fleet?action=events
 *
 * Authentication:
 * x-dashboard-key request header
 *
 * IMPORTANT:
 * DASHBOARD_KEY is suitable for controlled testing.
 * Production multi-tenant access requires user authentication
 * and server-side tenant authorization.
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

function getConfig() {
  const {
    TRACCAR_URL,
    TRACCAR_TOKEN,
    TRACCAR_ADMIN_USER,
    TRACCAR_ADMIN_PASS,
    DASHBOARD_KEY
  } = process.env;

  const url = (TRACCAR_URL || "").replace(/\/+$/, "");

  let authorization = "";

  if (TRACCAR_TOKEN) {
    authorization = `Bearer ${TRACCAR_TOKEN}`;
  } else if (TRACCAR_ADMIN_USER && TRACCAR_ADMIN_PASS) {
    authorization =
      "Basic " +
      Buffer.from(
        `${TRACCAR_ADMIN_USER}:${TRACCAR_ADMIN_PASS}`
      ).toString("base64");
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

function getHeaders(config) {
  return {
    Authorization: config.authorization,
    Accept: "application/json"
  };
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

function roundOrNull(value, digits = 2) {
  const number = numberOrNull(value);

  if (number === null) return null;

  const factor = Math.pow(10, digits);

  return Math.round(number * factor) / factor;
}

function getAttributes(position) {
  if (
    !position ||
    !position.attributes ||
    typeof position.attributes !== "object"
  ) {
    return {};
  }

  return position.attributes;
}

function normalizeDevice(device, position) {
  const p = position || {};
  const a = getAttributes(p);

  const speed = numberOrNull(p.speed);

  const io9 = numberOrNull(a.io9);

  const odometer = numberOrNull(a.odometer);
  const totalDistance = numberOrNull(a.totalDistance);

  const hours = numberOrNull(a.hours);

  return {
    id: device.id,

    name: device.name || "Unknown Device",

    imei: device.uniqueId || null,

    status: device.status || "unknown",

    lastUpdate: device.lastUpdate || null,

    category: device.category || null,

    model: device.model || null,

    phone: device.phone || null,

    // GPS

    lat: p.latitude ?? null,

    lon: p.longitude ?? null,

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

    // Device status

    ignition: a.ignition ?? null,

    motion: a.motion ?? null,

    power: numberOrNull(a.power),

    battery: numberOrNull(a.battery),

    fuel: numberOrNull(a.fuel),

    sat: numberOrNull(a.sat),

    rssi: numberOrNull(a.rssi),

    driver: a.driverUniqueId ?? null,

    // Digital inputs

    in1: a.in1 ?? null,

    in2: a.in2 ?? null,

    in3: a.in3 ?? null,

    // Digital outputs

    out1: a.out1 ?? null,

    out2: a.out2 ?? null,

    out3: a.out3 ?? null,

    // Analog input / weight sensor

    io9,

    sensorRaw: io9,

    /*
     * Teltonika AVL ID 9 is commonly Analog Input 1.
     *
     * Do not interpret the raw value as weight.
     * Confirm the sensor signal and scaling before
     * converting to kilograms or tons.
     */

    sensorVoltage:
      io9 !== null
        ? roundOrNull(io9 / 1000, 3)
        : null,

    sensorVoltageUnit: "V",

    sensorCalibrated: false,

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

    // Distance and hours

    odometerKm:
      odometer !== null
        ? roundOrNull(odometer / 1000)
        : totalDistance !== null
          ? roundOrNull(totalDistance / 1000)
          : null,

    hours:
      hours !== null
        ? roundOrNull(hours / 3600000)
        : null,

    // Complete sensor attributes

    attributes: a
  };
}

async function traccarGet(config, path) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    const response = await fetch(
      config.url + "/api" + path,
      {
        method: "GET",
        headers: getHeaders(config),
        signal: controller.signal
      }
    );

    if (!response.ok) {
      const error = new Error(
        `Traccar request failed: ${response.status}`
      );

      error.status = response.status;

      throw error;
    }

    return await response.json();

  } finally {
    clearTimeout(timeout);
  }
}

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

  const difference = to.getTime() - from.getTime();

  if (
    difference <= 0 ||
    difference > MAX_DAYS * 86400000
  ) {
    return null;
  }

  return { from, to };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");

    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const config = getConfig();

  if (!config.configured) {
    return res.status(500).json({
      error: "Server not configured"
    });
  }

  const suppliedKey = req.headers["x-dashboard-key"];

  if (
    typeof suppliedKey !== "string" ||
    suppliedKey !== config.dashboardKey
  ) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  let url;

  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return res.status(400).json({
      error: "Invalid request URL"
    });
  }

  const q = url.searchParams;

  const action = q.get("action") || "devices";

  try {

    // -----------------------------------
    // DEVICES AND LIVE POSITIONS
    // -----------------------------------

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
          error: "Invalid Traccar response"
        });
      }

      const positionsByDevice = new Map();

      for (const position of positions) {
        if (position && position.deviceId != null) {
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

    // -----------------------------------
    // REPORTS
    // -----------------------------------

    if (!Object.prototype.hasOwnProperty.call(REPORTS, action)) {
      return res.status(400).json({
        error: "Unknown action"
      });
    }

    const ids = validateDeviceIds(
      q.get("deviceId")
    );

    if (!ids) {
      return res.status
