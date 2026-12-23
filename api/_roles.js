// Roles and what each may do. Checked on the server for every change; the screens only hide buttons.
//   super_admin  Traccar administrator = Baseera staff. Everything.
//   legacy       a customer account that is not in a company yet. Keeps the rules it had before companies existed.
//   tenant_admin, fleet_manager, maintenance_manager, dispatcher, viewer  members of a company.
export const ROLES = ['tenant_admin', 'fleet_manager', 'maintenance_manager', 'dispatcher', 'viewer'];

const FLEET = ['workOrders', 'inspections', 'installs', 'loads'];
const FLEET_WRITERS = ['super_admin', 'legacy', 'tenant_admin', 'fleet_manager', 'maintenance_manager'];
// Traccar items a customer may change: own areas, alert rules and maintenance plans. Vehicles and accounts stay with Baseera.
const TRACCAR_WRITES = {
  super_admin: null, // no limit
  legacy: ['/geofences', '/notifications', '/maintenance', '/permissions'],
  tenant_admin: ['/geofences', '/notifications', '/maintenance', '/permissions'],
  fleet_manager: ['/geofences', '/notifications', '/maintenance', '/permissions'],
  maintenance_manager: ['/maintenance', '/permissions'],
  dispatcher: ['/geofences', '/notifications', '/permissions'],
  viewer: []
};

// The stricter of the company role and the Traccar account: a view-only Traccar account is always a viewer.
export function roleOf(me, membership) {
  if (me.administrator) return 'super_admin';
  if (me.readonly) return 'viewer';
  return membership?.role || 'legacy';
}
// Dispatchers also record loads (tonnage per trip); they do not touch maintenance records.
export const canWrite = (role, collection) =>
  collection === 'tickets' ? true : collection === 'loads' && role === 'dispatcher' ? true : FLEET.includes(collection) ? FLEET_WRITERS.includes(role) : role === 'super_admin';
// The company to scope data by: none for someone taken out of a company (their membership() says former, role viewer).
export const companyOf = m => m?.tenantId ? m : null;
export const canSeeInvoices = role => ['super_admin', 'legacy', 'tenant_admin'].includes(role);
export function canChangeTraccar(role, path) {
  const list = TRACCAR_WRITES[role];
  if (list === null) return true;
  return !!list && list.some(a => path === a || path.startsWith(a + '/'));
}
