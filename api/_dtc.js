// Meanings of 50 common generic OBD-II fault codes (SAE J2012 "P0" and generic "P2" codes), written in our own words,
// with how urgent each is and a first step. app.html keeps the same table as DTC; tests/dtc.test.mjs checks they match.
// Not covered: maker-specific codes (P1xxx and the like) and J1939 codes (SPN + FMI) from heavy trucks. Those, and any
// code not listed here, are shown as «غير معروف» with their number, never guessed.
// Urgency follows public sources (review finding 101), not a maker's manual: a technician should check the table once.
// sev: 3 = stop the vehicle safely now, 2 = check soon (before the next trip where possible), 1 = at the next service.
// [code]: [Arabic meaning, English meaning, sev, Arabic first step, English first step]
export const DTC = {
  P0045: ['خلل في دائرة التحكم بضغط التيربو', 'Turbo boost control circuit fault', 2, 'افحص توصيلات صمام التحكم بالتيربو والأسلاك', 'Check the turbo boost control valve wiring and connector'],
  P0087: ['ضغط الوقود في مجمع الحقن منخفض', 'Fuel rail pressure too low', 3, 'أوقف المركبة بأمان، فقد يتوقف المحرك فجأة، ثم افحص فلتر الوقود ومضخة الوقود وأي تسريب', 'Stop safely, as the engine may cut out; then check the fuel filter, the fuel pump and for leaks'],
  P0088: ['ضغط الوقود في مجمع الحقن مرتفع', 'Fuel rail pressure too high', 3, 'أوقف المركبة بأمان وأطفئ المحرك، فالضغط الزائد قد يتلف الحاقنات أو يسبب تسريبًا، ثم افحص منظم الضغط وحساسه', 'Stop safely and switch off: too much pressure can damage the injectors or cause a leak. Then check the regulator and its sensor'],
  P0093: ['تسريب كبير في نظام الوقود', 'Large fuel system leak', 3, 'أوقف المركبة بأمان وأطفئ المحرك وافحص التسريب، خطر حريق', 'Stop safely, switch off and look for the leak: fire risk'],
  P0100: ['خلل في دائرة حساس تدفق الهواء', 'Mass air flow sensor circuit fault', 1, 'افحص توصيلة حساس تدفق الهواء', 'Check the mass air flow sensor connector'],
  P0101: ['قراءة حساس تدفق الهواء خارج المتوقع', 'Mass air flow sensor reading out of range', 1, 'افحص فلتر الهواء وأي تسريب في مجرى الهواء', 'Check the air filter and the intake for leaks'],
  P0110: ['خلل في دائرة حساس حرارة الهواء الداخل', 'Intake air temperature sensor circuit fault', 1, 'افحص الحساس وتوصيلته', 'Check the sensor and its connector'],
  P0115: ['خلل في دائرة حساس حرارة سائل التبريد', 'Coolant temperature sensor circuit fault', 2, 'افحص الحساس وتوصيلته، فمؤشر الحرارة قد لا يكون دقيقًا', 'Check the sensor and wiring; the temperature gauge may be wrong'],
  P0117: ['إشارة حساس حرارة سائل التبريد منخفضة', 'Coolant temperature sensor signal low', 2, 'افحص أسلاك الحساس من التلامس مع الأرضي', 'Check the sensor wiring for a short to ground'],
  P0118: ['إشارة حساس حرارة سائل التبريد مرتفعة', 'Coolant temperature sensor signal high', 2, 'افحص أسلاك الحساس من القطع', 'Check the sensor wiring for an open circuit'],
  P0128: ['المحرك لا يصل إلى حرارة التشغيل', 'Engine not reaching operating temperature', 1, 'افحص الثرموستات', 'Check the thermostat'],
  P0130: ['خلل في دائرة حساس الأكسجين الأمامي', 'Front oxygen sensor circuit fault', 1, 'افحص الحساس وتوصيلته', 'Check the sensor and its connector'],
  P0171: ['خليط الوقود فقير (هواء زائد)', 'Fuel mixture too lean', 1, 'افحص تسريب الهواء وفلتر الوقود', 'Check for air leaks and the fuel filter'],
  P0172: ['خليط الوقود غني (وقود زائد)', 'Fuel mixture too rich', 1, 'افحص فلتر الهواء والبخاخات', 'Check the air filter and the injectors'],
  P0190: ['خلل في دائرة حساس ضغط الوقود', 'Fuel rail pressure sensor circuit fault', 2, 'افحص الحساس وتوصيلته', 'Check the sensor and its connector'],
  P0201: ['خلل في دائرة بخاخ السلندر 1', 'Injector circuit fault, cylinder 1', 2, 'افحص أسلاك البخاخ وتوصيلته', 'Check the injector wiring and connector'],
  P0217: ['حرارة المحرك مرتفعة جدًا', 'Engine overheating', 3, 'أوقف المركبة بأمان وأطفئ المحرك واتركه يبرد، ثم افحص سائل التبريد', 'Stop safely, switch off, let it cool, then check the coolant'],
  P0219: ['سرعة دوران المحرك تجاوزت الحد', 'Engine overspeed', 2, 'راجع أسلوب القيادة والتعشيق مع السائق', 'Review gear use and driving with the driver'],
  P0234: ['ضغط التيربو أعلى من الحد', 'Turbo overboost', 2, 'افحص صمام التحكم بالتيربو', 'Check the turbo boost control valve'],
  P0299: ['ضغط التيربو أقل من المطلوب', 'Turbo underboost', 2, 'افحص خراطيم التيربو وأي تسريب هواء', 'Check the turbo hoses for air leaks'],
  P0300: ['احتراق غير منتظم في أكثر من سلندر', 'Random or multiple cylinder misfire', 2, 'افحص البخاخات والضغط وجودة الوقود. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the injectors, compression and fuel quality. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0301: ['احتراق غير منتظم في السلندر 1', 'Misfire, cylinder 1', 2, 'افحص بخاخ السلندر 1 والضغط فيه. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the cylinder 1 injector and compression. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0302: ['احتراق غير منتظم في السلندر 2', 'Misfire, cylinder 2', 2, 'افحص بخاخ السلندر 2 والضغط فيه. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the cylinder 2 injector and compression. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0303: ['احتراق غير منتظم في السلندر 3', 'Misfire, cylinder 3', 2, 'افحص بخاخ السلندر 3 والضغط فيه. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the cylinder 3 injector and compression. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0304: ['احتراق غير منتظم في السلندر 4', 'Misfire, cylinder 4', 2, 'افحص بخاخ السلندر 4 والضغط فيه. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the cylinder 4 injector and compression. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0305: ['احتراق غير منتظم في السلندر 5', 'Misfire, cylinder 5', 2, 'افحص بخاخ السلندر 5 والضغط فيه. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the cylinder 5 injector and compression. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0306: ['احتراق غير منتظم في السلندر 6', 'Misfire, cylinder 6', 2, 'افحص بخاخ السلندر 6 والضغط فيه. إذا كانت لمبة المحرك تومض فأوقف المركبة بأمان، فقد يتلف المحفّز', 'Check the cylinder 6 injector and compression. If the engine lamp is flashing, stop safely: the catalyst can be damaged'],
  P0335: ['خلل في دائرة حساس عمود الكرنك', 'Crankshaft position sensor circuit fault', 3, 'أوقف المركبة بأمان، فقد يتوقف المحرك أثناء السير ولا يدور بعدها، ثم افحص الحساس وتوصيلته', 'Stop safely: the engine may stall while driving and not restart. Then check the sensor and its wiring'],
  P0340: ['خلل في دائرة حساس عمود الكامات', 'Camshaft position sensor circuit fault', 2, 'افحص الحساس وتوصيلته', 'Check the sensor and its connector'],
  P0016: ['عدم توافق توقيت الكرنك والكامات', 'Crankshaft and camshaft timing mismatch', 3, 'أوقف المركبة بأمان، فالاستمرار قد يتلف المحرك، ثم افحص سير أو جنزير التوقيت والحساسين', 'Stop safely: driving on can damage the engine. Then check the timing belt or chain and both sensors'],
  P0380: ['خلل في دائرة شمعات التسخين', 'Glow plug circuit fault', 1, 'افحص شمعات التسخين ومرحّلها', 'Check the glow plugs and their relay'],
  P0401: ['تدفق غازات إعادة التدوير (EGR) قليل', 'EGR flow insufficient', 1, 'افحص صمام EGR ونظفه من الكربون', 'Check and clean the EGR valve'],
  P0402: ['تدفق غازات إعادة التدوير (EGR) زائد', 'EGR flow excessive', 1, 'افحص صمام EGR من الالتصاق مفتوحًا', 'Check the EGR valve for sticking open'],
  P0404: ['أداء صمام إعادة التدوير (EGR) خارج المتوقع', 'EGR valve performance out of range', 1, 'افحص صمام EGR وحساس موضعه', 'Check the EGR valve and its position sensor'],
  P0420: ['كفاءة المحوّل الحفاز أقل من الحد', 'Catalytic converter efficiency below threshold', 1, 'افحص المحوّل الحفاز وحساسات الأكسجين', 'Check the catalytic converter and oxygen sensors'],
  P0470: ['خلل في حساس ضغط العادم', 'Exhaust pressure sensor fault', 1, 'افحص الحساس وخرطومه', 'Check the sensor and its hose'],
  P0480: ['خلل في دائرة مروحة التبريد', 'Cooling fan control circuit fault', 2, 'افحص المروحة ومرحّلها، وراقب حرارة المحرك', 'Check the fan and its relay; watch the engine temperature'],
  P0500: ['خلل في حساس سرعة المركبة', 'Vehicle speed sensor fault', 2, 'افحص الحساس وتوصيلته', 'Check the sensor and its connector'],
  P0506: ['سرعة الدوران في الوضع الخامل أقل من المتوقع', 'Idle speed lower than expected', 1, 'افحص نظام التحكم بالخمول وتسريب الهواء', 'Check the idle control and for air leaks'],
  P0507: ['سرعة الدوران في الوضع الخامل أعلى من المتوقع', 'Idle speed higher than expected', 1, 'افحص نظام التحكم بالخمول وتسريب الهواء', 'Check the idle control and for air leaks'],
  P0520: ['خلل في دائرة حساس ضغط الزيت', 'Oil pressure sensor circuit fault', 3, 'أوقف المركبة بأمان وأطفئ المحرك، فالحساس العاطل قد يخفي ضغط زيت منخفضًا فعلًا، ثم افحص مستوى الزيت والحساس', 'Stop safely and switch off: a failed sensor can hide truly low oil pressure. Then check the oil level and the sensor'],
  P0524: ['ضغط زيت المحرك منخفض جدًا', 'Engine oil pressure too low', 3, 'أوقف المركبة بأمان وأطفئ المحرك فورًا، ثم افحص مستوى الزيت', 'Stop safely and switch off now, then check the oil level'],
  P0562: ['جهد كهرباء المركبة منخفض', 'System voltage low', 2, 'افحص البطارية والدينامو وأطراف التوصيل', 'Check the battery, the alternator and the terminals'],
  P0563: ['جهد كهرباء المركبة مرتفع', 'System voltage high', 2, 'افحص منظم الجهد في الدينامو', 'Check the alternator voltage regulator'],
  P0700: ['وحدة ناقل الحركة سجلت عطلًا', 'Transmission control system fault', 2, 'اقرأ أكواد وحدة ناقل الحركة بجهاز الفحص', 'Read the transmission unit codes with a scan tool'],
  P0715: ['خلل في حساس سرعة دخول ناقل الحركة', 'Transmission input speed sensor fault', 2, 'افحص الحساس وتوصيلته', 'Check the sensor and its connector'],
  P0740: ['خلل في دائرة قابض محوّل العزم', 'Torque converter clutch circuit fault', 2, 'افحص دائرة القابض وزيت ناقل الحركة', 'Check the clutch circuit and transmission fluid'],
  P2002: ['كفاءة فلتر جسيمات الديزل (DPF) أقل من الحد', 'Diesel particulate filter efficiency below threshold', 2, 'افحص فلتر الجسيمات وحساس فرق الضغط', 'Check the particulate filter and its pressure sensor'],
  P2463: ['تراكم السخام في فلتر جسيمات الديزل (DPF)', 'Diesel particulate filter soot build-up', 2, 'ابحث أولًا عن سبب التراكم (رحلات قصيرة، حساس فرق الضغط، البخاخات)، ثم نفّذ التجديد حسب دليل الشركة المصنعة', 'First find why soot builds up (short trips, the pressure sensor, the injectors), then run a regeneration as the maker’s manual says'],
  P20EE: ['كفاءة نظام تقليل الانبعاثات (SCR) أقل من الحد', 'SCR NOx catalyst efficiency below threshold', 2, 'افحص مستوى وجودة سائل AdBlue', 'Check the AdBlue level and quality']
};

// A code as the device sent it -> what we know of it. Unknown codes come back with known: false and their own text.
export function dtcInfo(code) {
  const c = String(code ?? '').trim().toUpperCase().slice(0, 40);
  const x = Object.hasOwn(DTC, c) ? DTC[c] : null;
  return x ? { code: c, known: true, ar: x[0], en: x[1], sev: x[2], stepAr: x[3], stepEn: x[4] }
    : { code: c, known: false, ar: 'غير معروف', en: 'Unknown', sev: null, stepAr: null, stepEn: null };
}
