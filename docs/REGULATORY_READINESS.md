# Regulatory readiness (phase 8)

## ملخص بالعربية

المنصة **غير معتمدة** من هيئة النقل العامة، و**مافيهاش أي ربط** مع وصل أو أي جهة رسمية. اللي اتعمل في المرحلة دي هو فحص لبياناتنا إحنا: هل كل مركبة عندها لوحة ورقم تسلسلي و VIN وجهاز تتبع شغال ومربوط وبيبعت، وهل كل شركة عندها سجل تجاري ورقم ضريبي صحيح. الربط الفعلي هيتبني بس بعد ما نستلم المواصفة الرسمية ونحصل على الموافقة.

## What exists

- `GET /api/readiness`: for each company and active vehicle, whether these facts are present and valid **in our data**:

| Check | Rule used | Notes |
|---|---|---|
| Company CR number | 10 digits | CR or unified number |
| Company VAT number | 15 digits, starts and ends with 3 | |
| Plate | letters (Arabic or Latin) and digits, 2 to 12 characters | Exact format to confirm with the specification |
| Sequence number | digits only (from the registration card) | New field, migration 007 |
| VIN | 17 characters, no I, O or Q | No check-digit test: it is not used for every market |
| Tracking device | exactly one device installed or active on the vehicle | Registry (phase 5) |
| Linked | the device is active and linked to Traccar | |
| Reporting | Traccar received data from it in the last 24 hours | `unknown` when Traccar could not be read |

- New vehicle fields: `sequenceNo` and `plateType` (free text until the official list of plate types is known).
- Visible to staff, company admins and fleet managers (own company only). Read only.
- The answer always carries `integration.status: "not built"` so no screen can present it as a connection.

## What does not exist, on purpose

- No connection to WASL, TGA or any other authority. No endpoint, credential, message format or reporting interval is written in the code, because none has been received from the authority.
- No wording anywhere in the platform should say the service is approved, licensed or linked. The website text was reviewed in the audit (docs/BASEERA_TECHNICAL_AUDIT.md, "Regulatory wording").

## How the integration should be built, once allowed

1. Obtain the official specification and test environment from the authority, through the company's formal application.
2. Build a separate module with its own queue (outbox table), retries, and an audit log of every message sent and every answer received.
3. Feed it only from vehicles that pass this readiness check.
4. Keep credentials in server environment variables only; never in the browser or the repository.
5. Test against the authority's test environment before any production use, and get written confirmation of approval before saying so anywhere.

## Questions for the owner and the authority

1. Which legal entity applies, and is an application already filed? ("In qualification" should be said only after filing.)
2. Which vehicles are already reported to the authority through the current tracking provider, and how will they move without a gap?
3. Data hosting: must servers and backups be inside the Kingdom? (Affects where PostgreSQL and Traccar run.)
4. Retention: how long must positions and events be kept? (`EVENT_KEEP_DAYS` today defaults to 180 days for events; Traccar keeps positions until deleted.)
5. Which fields does the authority require for a vehicle, a driver and an operator, and in which format?
