بصيرة | Baseera — الموقع + المنصة

1) العرض التجريبي: افتح platform.html من الموقع واضغط "تجربة المنصة ببيانات تجريبية".

2) التشغيل على جهازك مع Traccar:
   ثبّت Node.js 20 أو أحدث، عدّل القيم في start-local.bat، ثم شغّله.
   المنصة: http://localhost:3000/platform.html  (ادخل بحساب Traccar نفسه)
   بيانات العمل تُحفظ في data/baseera-store.json — خذ منها نسخة احتياطية.

3) Vercel — المتغيرات (Settings > Environment Variables):
   TRACCAR_URL            عنوان خادم Traccar                                   (مطلوب)
   DATABASE_URL           رابط PostgreSQL                                      (مطلوب للحفظ المشترك)
   FORWARD_SECRET         كلمة سر طويلة من اختيارك. بدونها تتوقف التنبيهات     (مطلوب للتنبيهات)
   CRON_SECRET            كلمة سر طويلة من اختيارك. بدونها يتوقف التقرير الشهري (مطلوب للتقرير)
   LEAD_WEBHOOK_URL       وجهة طلبات الموقع وتذاكر الدعم
   TRACCAR_ADMIN_USER / TRACCAR_ADMIN_PASS / REPORT_WEBHOOK_URL    التقرير الشهري
   WA_TOKEN / WA_PHONE_ID / WA_TO / WA_TEMPLATE / OWNER_WHATSAPP   واتساب
   TG_BOT_TOKEN / TG_CHAT_ID                                       تيليجرام
   SESSION_DAYS           مدة بقاء تسجيل الدخول بالأيام (الافتراضي 7، من 1 إلى 30)
   STATUS_SHOW_DEVICES    اكتب true لعرض عدد المركبات في صفحة حالة الخدمة (مخفي افتراضيًا)
   TRACCAR_TOKEN / DASHBOARD_KEY     للتتبع المباشر داخل الصفحة الرئيسية فقط (مفتاح واحد يرى كل المركبات — لا تعطه لعميل)

4) إنشاء جداول قاعدة البيانات (مرة واحدة، قبل نشر هذه النسخة):
   انسخ محتوى db/migrations/001_business_data.sql في محرر SQL عند مزود القاعدة وشغّله،
   أو:  npm install  ثم  DATABASE_URL=... npm run migrate

5) تنبيهات Traccar: في إعدادات Traccar اجعل event.forward.url =
   https://نطاقك/api/events-hook?secret=قيمة_FORWARD_SECRET

6) بيانات قديمة محفوظة في متصفحك؟ بعد إعداد القاعدة: الإعدادات > "نقلها للخادم" (بحساب المدير، من نفس المتصفح).

لا ترفع start-local.bat بعد وضع القيم الحقيقية فيه.
ملاحظة: النطاق baseera.sa وأي بيانات تواصل في القوالب أمثلة حتى يتم الحجز الرسمي.
الاختبارات: npm test     المستندات الفنية: docs/
