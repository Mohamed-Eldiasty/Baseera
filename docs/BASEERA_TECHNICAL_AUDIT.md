# Baseera: Technical Audit

Date: 23 December 2026. Base commit: `9c4c4c0`. Branch: `claude/stabilization-and-audit`.

## ملخص بالعربية

- المنصة (`platform.html`) تعمل فعليًا فوق Traccar، لكن بيانات العمل كانت محفوظة في متصفح واحد. نُقلت إلى PostgreSQL مع عزل بين العملاء.
- أُغلقت ثلاث ثغرات: تنبيهات بلا كلمة سر، تخطي مسارات Traccar، وتقرير شهري مفتوح.
- نموذج التواصل في الصفحة الرئيسية لم يكن يرسل أي شيء للشركة. تم إصلاحه.
- يوجد منصتان مختلفتان في المشروع (واحدة داخل `index.html` وأخرى في `platform.html`). يجب اختيار واحدة.
- اختُبرت الحسابات على Traccar 6.18.1 حقيقي (نسخة اختبار مؤقتة). لم يُختبر خادمك أنت ولا Vercel ولا جهاز GPS.

## How this was checked

Server code was read in full. The platform code and the embedded platform's live-data path were read; the rest of the embedded platform (about 2,500 lines) was sampled and opened screen by screen. API tests ran against a stand-in for Traccar and a real PostgreSQL 16. Customer accounts were then tested in Chrome against a temporary, real Traccar 6.18.1 server with simulated positions. The platform was opened in Chrome as administrator, as two customers, and in demo mode.

**Not checked:** the owner's own Traccar server and its data, the Vercel deployment and its settings, WhatsApp/Telegram delivery, any GPS device, CAN/J1939 data.

## Inventory

| Part | Files | State |
|---|---|---|
| Public site | `index.html`, `devices`, `pricing`, `support`, `status`, `privacy` | Working. `index.html` is about 3 MB because it embeds images and a second platform |
| Platform A | `platform.html`, `assets/platform-*.js` | Working, 15 screens, Arabic only, individual logins through Traccar |
| Platform B | Encoded inside `index.html` | Demo works, Arabic and English. Live mode uses one shared key |
| API | `api/*.js` | Working, see fixes below |
| Assistant | `assistant.js` | Answers from a built-in list. It calls `/api/chat`, which does not exist, then falls back |

## Findings

Status: **Fixed** means changed and tested on this branch.

| # | Level | Finding | Status |
|---|---|---|---|
| 1 | Critical | Work orders, inspections, tickets, invoices, plans and settings lived in one browser's `localStorage` | Fixed (platform A) |
| 2 | Critical | `events-hook` accepted alerts from anyone if `FORWARD_SECRET` was unset | Fixed: refuses to run without it |
| 3 | Critical | The Traccar proxy accepted `../` in the path | Fixed |
| 4 | Critical | The home page contact form never sent anything: `lead-form.js` was not loaded, so the visitor got a text file | Fixed |
| 5 | High | `lead.js` replied "ok" when nothing had been delivered | Fixed: saved, delivery status recorded, failure shown |
| 6 | High | `monthly-report` was open if `CRON_SECRET` was unset | Fixed |
| 7 | High | Customers could open the billing and company-settings screens and edit them in their browser | Fixed on screen and on the server |
| 8 | High | Platform B, live mode, shows sample records (6 customers, 12,410 SAR monthly revenue, 3 work orders) | Partly fixed: a clear notice is shown. The records should be removed |
| 9 | High | Platform B, live mode: one `DASHBOARD_KEY` shows every vehicle to whoever holds it | Open. Never give it to a customer |
| 10 | High | Two platforms with separate data and features | Decided: `platform.html` continues. The embedded one becomes a demo |
| 11 | High | Customer accounts were created with unlimited devices and could delete vehicles together with their history | Fixed: new accounts are locked, older ones are flagged with a lock button, and the server refuses these changes |
| 12 | High | Invoices can be issued with no VAT number (the QR then holds zeros). Legal compliance is not verified | Open: do not use for real invoices |
| 13 | Medium | `start-local.bat` served only the home page and `/api/fleet` | Fixed |
| 14 | Medium | Demo and real records shared the same browser storage | Fixed |
| 15 | Medium | Installation photos are counted but never uploaded | Open |
| 16 | Medium | `privacy.html` is a published draft with empty placeholders, and promises daily backups that are not set up in this repository | Open |
| 17 | Medium | Truck productivity by tonnage does not exist in live data | Server side done in phase 6 (`/api/analytics`); screen open |
| 18 | Medium | Platform A has no English version | Open |
| 19 | Medium | Packages differ: three on `pricing.html`, four on the home page, and separate prices in the platform | Open |
| 20 | Medium | No automated tests | Fixed for the API. Phase 2 adds GitHub Actions on every pull request, with PostgreSQL |
| 21 | Low | `/api/status` publishes the number of devices | Fixed in phase 2: hidden unless `STATUS_SHOW_DEVICES=true` |
| 23 | High | The administrator did not see vehicles that a customer had added | Fixed: linked at sign-in |
| 24 | Medium | Traccar errors sent internal Java details to the browser | Fixed |
| 22 | Low | Map error (`_leaflet_pos`) when switching quickly between map screens in platform B | Open |

## Regulatory wording

The site says Baseera is "in qualification" with TGA and that WASL linkage follows approval. It does not claim approval. The handover describes qualification as **planned**, so "in qualification" should be used only once an application has actually been filed. Nothing in the code talks to WASL.

## Deployment risks

1. After this branch is deployed, alerts and the monthly report stop until `FORWARD_SECRET` and `CRON_SECRET` are set.
2. Until `DATABASE_URL` is set, platform A keeps working from the browser and shows a warning in Settings.
3. If `DATABASE_URL` is set but the tables are not created, business screens show an error. Create the tables first.
4. `package.json` now has one dependency (`pg`), which Vercel installs.
