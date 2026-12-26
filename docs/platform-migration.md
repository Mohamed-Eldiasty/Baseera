# Moving the old platform into the unified platform

The old platform is `/platform.html` (scripts in `assets/platform-*.js`). The unified platform is the modern design, `app.html`,
opened from the site at `/#platform/live` (live data) or `/#platform/fleet` (simulation).

Nothing in the old platform is removed until its screen is moved. Each old screen keeps working. A screen that also exists
in the unified platform shows a link that opens the same screen there.

## Links

- `/#platform/live/<screen>` and `/#platform/fleet/<screen>` open the unified platform on that screen, for example
  `/#platform/live/sims`. `<screen>` is the unified platform's own name (the table below).
- `/app.html?mode=live#<screen>` opens the same screen without the site around it.
- Old links (`/platform.html#<old screen>`) to a screen marked **Moved** open that screen in the unified platform
  (`/#platform/live/<screen>`, or `/#platform/fleet/<screen>` from the old demo). The old page still opens every other
  screen; each one is redirected only once it is Moved. Anything after `?` in an old link is dropped.

## Screens

Status: **Moved** means every feature of the old screen was compared and is in the unified platform. **Counterpart** means
the unified platform has a screen for the same job but the two have not been compared feature by feature yet.
**Not yet** means the unified platform has no such screen. **Partly moved** means part of the old screen is in the unified platform and the rest is listed.

| Old screen (`#name`) | Unified platform | Status | Still missing |
|---|---|---|---|
| Dashboard (`dash`) | `dash` | Counterpart | Not compared |
| Live map (`map`) | `map` | Counterpart | Not compared |
| Route history (`history`) | `replay` | Counterpart | Not compared |
| Geofences (`geofences`) | `geo` | Counterpart | Not compared. The old screen saves geofences in Traccar; the unified one keeps them in the browser in live mode |
| Alerts (`alerts`) | `alerts` | Counterpart | Not compared. The old screen has customer WhatsApp settings |
| Vehicles and engine readings (`vehicles`) | `sens` | Counterpart | Not compared |
| Devices (`devices`) | `devices` | Moved | Device list, health checks, search, export (CSV and Excel, every Excel cell kept as text), edit, delete, SMS setup text, the customer column (editing, deleting and the setup text for system administrators signed in; changes go to Traccar through `/api/traccar` as that account, and the customer field links the vehicle to that customer's account as before). Nothing left in the old screen |
| Device and vehicle registry (`registry`) | `registry` | Moved | Nothing. The devices, vehicles and equipment, and SIM cards lists from `/api/registry` (SIM cards for system administrators only, as before), adding and editing a vehicle or equipment, and CSV and Excel export of the devices list (the Excel file keeps IMEI and ICCID as text). For system administrators on live data: device status changes with the same tick before a linked device leaves its company (its Traccar record is archived), importing devices and SIM cards from Excel or CSV with the same columns and result table, and linking to Traccar by IMEI. Added beyond the old screen, which had no buttons for them though `/api/registry` had: swapping a device in a vehicle (the SIM and the vehicle's records move with it, with the same tick when the old device leaves its company) and attaching or removing a SIM. Needs a signed-in account; the access key alone shows a note. The simulation builds the registry from the demo fleet and shows no device actions. |
| Install a device (`onboard`) | `onboard` | Moved | Nothing. One device with the installer's checklist, the receiver's name, notes and how many photos were taken (the photos stay on the installer's device, as before), the SMS setup text and a first-signal check; bulk import from Excel or CSV with the same checks (name, IMEI, duplicates, the registry's ICCID rule, a warning for numbers Excel may have rounded) and a template. System administrators only, signed in; devices go to Traccar through `/api/traccar` as that account, the install record to `/api/store`. The template is Excel, with a CSV template if the Excel library can't load. |
| SIM cards (`sims`) | `sims` | Moved | The list follows the customer picker beside the live badge, as the old screen's did. Export is CSV or Excel (every Excel cell kept as text) |
| Heavy equipment (`equipment`) | `equip` | Counterpart | Not compared |
| Maintenance (`maintenance`) | `maint` | Moved | Nothing. For an account signed in, the same four tabs from the same places: work orders and daily inspections from the company store (every page, for the vehicles the account can see; add, edit and close a work order with downtime hours and cost, CSV or Excel export; an inspection of the ten items, and a corrective work order offered for its failed items), preventive plans from Traccar (each vehicle's plans with the engine hours or distance left, read six vehicles at a time; a new plan is saved in Traccar as the account and linked to one vehicle or all of them; a work order from a plan), and 30-day reliability from `/api/analytics` (availability, failures, MTBF, MTTR and cost, "Data missing" where downtime was not entered, never zero). The customer picker narrows the vehicles and records. The access key alone shows a note and sends nothing. Demo keeps its sample screen. |
| Analytics and loads (`analytics`) | `analytics` | Counterpart | Not compared. The old screen records loads |
| Reports (`reports`) | `reports` | Counterpart | Not compared |
| Customers (`customers`) | `customers` | Moved | Moved: the customer list with vehicles, online count, open work orders and tickets, unpaid invoices, plan and status; new account (with linking the vehicles whose customer field has the same name), edit, vehicle links, lock editing, disable and enable. System administrators only, signed in; writes go to Traccar through `/api/traccar` as that account, and plans to the company store. Opening the page no longer links loose vehicles to the administrator, as the old screen did. Showing the platform for one customer is the customer picker beside the live badge (see the note under this table). |
| Companies and users (`companies`) | `companies` | Moved | Nothing. Same `/api/tenants` reads and saves: a system administrator lists, adds and edits companies and puts each customer account in one company with one role; a company user sees their own company, and its members if they are its admin. Needs a signed-in account; the access key alone shows a note. The simulation builds companies from the demo fleet groups and keeps changes on that page only |
| Subscriptions and invoices (`billing`) | `billing` | Moved | Nothing. For an account signed in, the invoices from the company store (a year at first, then every older page): a system administrator edits the plans, issues an invoice for one customer and one month (the customer's active vehicles, the plan the customer has, an optional customer VAT number; the server numbers it and works out the amounts), views and prints it, and records or undoes payment; any other account sees its own invoices and can view and print them. The customer picker narrows the list and the customers. Simplified tax invoices with the phase-one QR code, not ZATCA e-invoices. Simulation keeps its sample screen |
| Company accounts and service levels (`accounts`) | `accounts` | Moved | Nothing. Same `/api/accounts` reads and saves: the totals, each company's subscription, billable vehicles, monthly revenue, onboarding steps, unpaid invoices and support response rates (system administrators and company admins, as before); editing a subscription, the support targets and the monthly subscription billing run, preview then issue (administrators only, in live mode). Issuing sends only the companies the preview showed. |
| Regulatory readiness (`readiness`) | `ready` (named "Registration data check") | Moved | Nothing. Same report from `/api/readiness`, plus CSV export. Needs a signed-in account; the access key is not enough |
| Support (`support`) | `support` | Moved | Nothing. New ticket, ticket list with paging, status change, and the website requests list for Traccar administrators. Same company store (`/api/store`) and the same server-side team notice for a new ticket. A system administrator can pick the customer a ticket is for (from the Traccar customer accounts), and the vehicle list then shows that customer's vehicles; the server keeps the ticket under that customer's account and company, as with the old screen's customer picker. When the company store is not set up, the ticket goes to the team through `/api/lead`, as before, and the screen says it will not show in the list. Needs a signed-in account; the access key alone shows a note. In the simulation, tickets stay in that browser and reach nobody. |
| Change log (`audit`) | `audit` | Moved | Nothing. Same log from `/api/audit` (system administrators only), with the type filter and before/after details. The simulation shows no sample entries |
| Settings (`settings`) | `settings` | Moved | Nothing. For a system administrator signed in: the company and server settings from the company store (business name, VAT and commercial registration numbers for invoices, the GPS server address and SIM APN the device setup text uses, daily work hours and the low-voltage limit). Saving them changes no device and no Traccar setting. For any signed-in account: a backup of the server records the account can see, all of them paged (loads and calibrations included). For administrators: restoring a backup (adds missing records only, after a confirmation) and moving the old platform's records still kept in this browser to the server, as before. The phone install hint. The unified screen's own settings (language, theme, map, simulation, this browser's backup) stay as they were |

Customer picker. The old screens had a customer picker for staff that narrowed every screen to one customer. In the unified platform a system administrator signed in sees it beside the live badge: all customers, one customer, or the vehicles no customer sees. It narrows the vehicles every fleet screen shows (map, dashboard, reports, SIM cards and the rest), the support tickets and the install log. It only narrows what the page shows: requests still go as the same account, and a customer's own sign-in is limited by the server. The administration screens (customers, companies and users, registry, device editing, billing) still list everything. The choice lasts for the browser tab and is cleared on sign-in and sign-out.

## SIM cards

In live mode the unified screen reads, for each device the account can see, the phone number and the `simOperator`,
`simIccid` and `simRenewal` attributes saved on the device in Traccar (the old install and registry screens write them).
Values are shown as entered. Nothing is looked up from an operator and nothing is guessed. In the simulation the operators
and renewal dates are sample values, and the screen says so.
