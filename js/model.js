// Data shapes, upgrades from older shapes, and name matching.
// Pure functions only (no screen or storage code), so they can be shared by
// the database upgrade, the import, and the app itself.

export const SCHEMA_VERSION = 3;

export function uid() {
  if (self.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
export const nowIso = () => new Date().toISOString();

// IDs we accept from imported files: letters, digits, "-" and "_" only.
export const isSafeId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);

const numOrNull = (v) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
const intOrNull = (v) => { const n = numOrNull(v); return n === null ? null : Math.round(n); };

// ---------- normalizers: accept the v1 (v0.5.x) shape or the v2 shape, return v2 ----------
export function normalizeExercise(x) {
  const created = x.createdAt || nowIso();
  return {
    id: x.id || uid(),
    name: String(x.name ?? '').trim() || 'Unnamed',
    hidden: x.hidden !== undefined ? !!x.hidden : !!x.archived,
    createdAt: created,
    updatedAt: x.updatedAt || created,
    lastUsed: x.lastUsed || null,
    variants: (x.variants || []).map((v) => normalizeVariant(v, created))
  };
}
export function normalizeVariant(v, fallbackDate) {
  const created = v.createdAt || fallbackDate || nowIso();
  return {
    id: v.id || uid(),
    name: String(v.name ?? '').trim() || 'Unnamed',
    hidden: v.hidden !== undefined ? !!v.hidden : !!v.archived,
    createdAt: created,
    updatedAt: v.updatedAt || created,
    subvariants: (v.subvariants || []).map((x) => normalizeChild(x, created)), // v3: further breakdowns of this variant
    machines: (v.machines || []).map((x) => normalizeChild(x, created))        // v3: named machines (for "Machine" variants)
  };
}
// subvariants and machines share one simple shape
export function normalizeChild(x, fallbackDate) {
  const created = x.createdAt || fallbackDate || nowIso();
  return { id: x.id || uid(), name: String(x.name ?? '').trim() || 'Unnamed', hidden: !!x.hidden, createdAt: created, updatedAt: x.updatedAt || created };
}
// A variant gets a machine list when its name contains the word "machine" ("Machine", "Plate-loaded machine", "Smith Machine").
export const isMachineVariant = (v) => !!v && nameWords(v.name).includes('machine');
export function normalizeActivity(a) {
  const created = a.createdAt || nowIso();
  return { id: a.id || uid(), name: String(a.name ?? '').trim() || 'Unnamed', hidden: !!a.hidden, createdAt: created, updatedAt: a.updatedAt || created };
}
export function normalizeSet(s) {
  const minis = ((s.myo && s.myo.minis) || []).map((m) => (m && typeof m === 'object' ? { id: m.id || uid(), reps: intOrNull(m.reps) } : { id: uid(), reps: intOrNull(m) }));
  const f = s.force;
  return {
    id: s.id || uid(),
    weight: numOrNull(s.weight),
    reps: intOrNull(s.reps),
    types: Array.isArray(s.types) ? s.types.map(String) : [],
    rom: intOrNull(s.rom),
    rpe: intOrNull(s.rpe),
    drops: (s.drops || []).map((d) => ({ id: d.id || uid(), weight: numOrNull(d.weight), reps: intOrNull(d.reps) })),
    myo: { target: intOrNull(s.myo && s.myo.target), minis },
    force: f && typeof f === 'object' ? { id: f.id || uid(), reps: intOrNull(f.reps) } : null
  };
}
export function normalizeEntry(e) {
  if (e.kind === 'cardio') {
    return { id: e.id || uid(), kind: 'cardio', activityId: e.activityId || null, minutes: intOrNull(e.minutes), miles: numOrNull(e.miles), calories: intOrNull(e.calories), note: String(e.note ?? '') };
  }
  return { id: e.id || uid(), kind: 'lift', exerciseId: e.exerciseId || null, variantId: e.variantId || null,
    subvariantId: e.subvariantId || null, machineId: e.machineId || null, note: String(e.note ?? ''), sets: (e.sets || []).map(normalizeSet),
    incline: normalizeIncline(e.incline) };
}
// Incline grade (v0.10): one per exercise entry. unit 'deg' = degrees (0–90), 'setting' = a numbered bench/machine position (0–99).
// Values go to the nearest half. Out-of-range values are dropped. null when nothing was chosen.
export const INCLINE_UNITS = ['deg', 'setting'];
export function inclineValue(v, unit) {
  const n = numOrNull(v);
  if (n === null) return null;
  const r = Math.round(n * 2) / 2;
  const max = unit === 'setting' ? 99 : 90;
  return r >= 0 && r <= max ? r : null;
}
export function normalizeIncline(x) {
  if (!x || typeof x !== 'object' || !INCLINE_UNITS.includes(x.unit)) return null; // unknown unit: can't tell what the number meant
  return { value: inclineValue(x.value, x.unit), unit: x.unit };
}
// A name counts as an incline when it has the word "incline" (or "inclined"/"inclines"); "Decline" doesn't match.
export const hasInclineWord = (name) => nameWords(name).some((w) => w === 'incline' || w === 'inclined');
export function normalizeWorkout(w) {
  const created = w.createdAt || w.date || nowIso();
  return {
    id: w.id || uid(),
    type: w.type === 'cardio' ? 'cardio' : 'weights',
    name: String(w.name ?? ''),
    date: w.date || created,
    endedAt: w.endedAt || null,
    noTime: w.noTime === true, // v0.12: no start time (date kept at local noon)
    createdAt: created,
    updatedAt: w.updatedAt || created,
    entries: (w.entries || []).map(normalizeEntry)
  };
}

// ---------- name matching (duplicate check) ----------
function singular(word) {
  if (word.length <= 3) return word;
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (/(sses|ches|shes|xes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}
// "Pull-Ups", "pull ups", "Pullup" → "pullup". Words are kept for order-insensitive checks.
export function nameWords(s) {
  return String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map(singular);
}
export const nameKey = (s) => singular(nameWords(s).join('')); // "Pull Ups" → "pullup"

// Optimal string alignment distance (Levenshtein + swapped neighbours).
function osa(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[m][n];
}
// Close (but not exact) match: a typo-level difference, or the same words in another order.
export function isClose(a, b) {
  const ka = nameKey(a), kb = nameKey(b);
  if (!ka || !kb || ka === kb) return false;
  const wa = nameWords(a).slice().sort().join(' '), wb = nameWords(b).slice().sort().join(' ');
  if (wa === wb) return true;
  const len = Math.max(ka.length, kb.length);
  if (len < 5) return false;
  return 1 - osa(ka, kb) / len >= 0.85;
}
// items: [{id, name, hidden}]. Returns the exact match (if any) and up to 3 close ones.
export function findNameMatches(items, name, selfId) {
  const key = nameKey(name);
  const pool = items.filter((x) => x.id !== selfId);
  const exact = pool.find((x) => nameKey(x.name) === key) || null;
  const close = exact ? [] : pool.filter((x) => isClose(x.name, name)).slice(0, 3);
  return { exact, close };
}

// ---------- weeks (calendar + streak) ----------
export function startOfWeek(d, weekStart) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offset = weekStart === 'sun' ? x.getDay() : (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - offset);
  return x;
}
export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// Consecutive weeks (ending this week or last week) that have at least one workout.
export function weeklyStreak(workoutDates, weekStart, today = new Date()) {
  const weeks = new Set(workoutDates.map((iso) => dayKey(startOfWeek(new Date(iso), weekStart))));
  let wk = startOfWeek(today, weekStart);
  const thisWeekDone = weeks.has(dayKey(wk));
  if (!thisWeekDone) wk = addDays(wk, -7); // an empty current week doesn't break the streak until it ends
  let n = 0;
  while (weeks.has(dayKey(wk))) { n++; wk = addDays(wk, -7); }
  return { weeks: n, thisWeekDone };
}

// ---------- weigh-ins (v3) ----------
// One per calendar day. date = 'YYYY-MM-DD' (local), weight in lb.
export function normalizeWeighIn(x) {
  const created = x.createdAt || nowIso();
  return { id: x.id || uid(), date: String(x.date || '').slice(0, 10), weight: numOrNull(x.weight), createdAt: created, updatedAt: x.updatedAt || created };
}
const dayNum = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
export { dayNum };
// Trend weight: an exponentially weighted moving average (as in "The Hacker's Diet").
// Each day the trend moves 10% of the way toward that day's weigh-in; gaps between
// weigh-ins are handled as if the trend kept easing over the missing days.
export const TREND_ALPHA = 0.1;
export function trendSeries(weighIns) {
  const pts = weighIns.filter((x) => x.weight !== null && x.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  let trend = null, prevDay = null;
  return pts.map((p) => {
    const day = dayNum(p.date);
    if (trend === null) trend = p.weight;
    else { const a = 1 - Math.pow(1 - TREND_ALPHA, Math.max(1, day - prevDay)); trend += a * (p.weight - trend); }
    prevDay = day;
    return { date: p.date, day, weight: p.weight, trend, id: p.id };
  });
}
// Rate of change in lb/week: least-squares slope of the trend line over the given points.
// Needs at least 2 weigh-ins at least 3 days apart, otherwise null.
export function weeklyRate(series) {
  if (series.length < 2 || series[series.length - 1].day - series[0].day < 3) return null;
  const n = series.length, mx = series.reduce((a, p) => a + p.day, 0) / n, my = series.reduce((a, p) => a + p.trend, 0) / n;
  let num = 0, den = 0;
  for (const p of series) { num += (p.day - mx) * (p.trend - my); den += (p.day - mx) ** 2; }
  return den ? (num / den) * 7 : null;
}
