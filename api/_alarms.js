// Names of Traccar's alarm codes (position attribute "alarm", Position.ALARM_* in Traccar), in Arabic and English.
// app.html keeps the same table as ALARMS; tests/alarms.test.mjs checks the two stay the same.
// Traccar can raise several alarms at once as "sos,powerCut". A code not in the table is shown as it came, never guessed.
export const ALARMS = {
  general: ['إنذار عام', 'General alarm'],
  sos: ['استغاثة', 'SOS'],
  accident: ['حادث', 'Accident'],
  tow: ['سحب المركبة', 'Towing'],
  movement: ['حركة المركبة', 'Movement'],
  vibration: ['اهتزاز', 'Vibration'],
  overspeed: ['سرعة زائدة', 'Overspeed'],
  idle: ['تشغيل المحرك دون حركة', 'Idling'],
  highRpm: ['دوران محرك مرتفع', 'High RPM'],
  hardBraking: ['فرملة قوية', 'Hard braking'],
  hardAcceleration: ['تسارع قوي', 'Hard acceleration'],
  hardCornering: ['انعطاف حاد', 'Hard cornering'],
  fatigueDriving: ['إرهاق السائق', 'Driver fatigue'],
  temperature: ['درجة حرارة خارج الحد', 'Temperature out of range'],
  door: ['فتح الباب', 'Door opened'],
  fault: ['عطل', 'Fault'],
  powerCut: ['فصل الكهرباء', 'Power cut'],
  powerRestored: ['عودة الكهرباء', 'Power restored'],
  lowPower: ['جهد كهرباء المركبة منخفض', 'Low vehicle power'],
  lowBattery: ['بطارية الجهاز ضعيفة', 'Low device battery'],
  powerOff: ['إطفاء الجهاز', 'Device off'],
  tampering: ['عبث بالجهاز', 'Tampering'],
  removing: ['نزع الجهاز', 'Device removed'],
  gpsAntennaCut: ['فصل هوائي GPS', 'GPS antenna cut'],
  jamming: ['تشويش', 'Jamming']
};

// "sos,powerCut" -> "استغاثة، فصل الكهرباء"; an unknown code keeps its own text (cut to 40 characters).
export function alarmName(code, lang = 'ar') {
  const i = lang === 'en' ? 1 : 0;
  return String(code ?? '').split(',').map(s => s.trim()).filter(Boolean)
    .map(c => Object.hasOwn(ALARMS, c) ? ALARMS[c][i] : c.slice(0, 40)).join(i ? ', ' : '، ');
}
