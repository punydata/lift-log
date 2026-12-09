import * as db from './db.js';
import { findNameMatches, normalizeWorkout, normalizeExercise, startOfWeek, dayKey, addDays, weeklyStreak, nameKey, nowIso, isMachineVariant, trendSeries, weeklyRate, dayNum, TREND_ALPHA, hasInclineWord, inclineValue } from './model.js';
import { buildExportZip, readImportFile, planImport } from './backup.js';
import { RELEASE_NOTES } from './notes.js';

// ============================================================
// State: everything is loaded into memory at start; every change is
// written straight back to on-device storage.
// ============================================================
const S = { ex: new Map(), wo: new Map(), act: new Map(), merges: new Map(), wi: new Map() };
const app = document.getElementById('app');
const APP_VERSION = 'v0.12.0';
const ENV = (self.LIFTLOG_ENV && self.LIFTLOG_ENV.ENV) || 'live';
const SET_TYPES = ['Warmup', 'Drop Set', 'Superset', 'Myo-rep Match', 'Force Reps'];

// Which optional fields are shown. Saved on the phone; turning one off only hides it.
const DEFAULT_SETTINGS = { variant: true, setTypes: true, rom: true, rpe: true, notes: true, history: true, subvariants: false, machines: false, weighHome: true, lifetime: true, incline: false };
// weighHome = body weight tracking across the whole app (the key name is kept from v0.7, when it only covered the home card).
const SETTING_LABELS = [
  ['variant', 'Exercise variants', 'Barbell, Dumbbell, Cable… Off: the variant step is skipped when adding exercises.'],
  ['setTypes', 'Set types', 'Warmup, Drop Set, Superset, Myo-rep Match, Force Reps'],
  ['rom', 'ROM (range of motion)', '1–5 scale on each set'],
  ['rpe', 'RPE (effort)', '1–10 scale on each set'],
  ['notes', 'Notes', 'Free-text notes on each exercise and cardio entry'],
  ['history', 'Last 3 sessions panel', 'Your recent sets for the exercise you are logging']
];
const THEMES = [
  ['chalk', 'Chalk', 'Clean light gray', '#F2F3F5', '#FFFFFF', '#2563EB', '#14B8A6'],
  ['oat-milk', 'Oat Milk', 'Creamy warm white', '#F5EFE4', '#FFFCF6', '#B5562F', '#5E8C6A'],
  ['sage', 'Sage', 'Soft green light', '#EBF0EA', '#FAFCF9', '#3F7A55', '#C4823A'],
  ['varsity', 'Varsity', 'Retro light', '#F1E2B8', '#FBF2D8', '#9E2F2A', '#1F5C73'],
  ['iron', 'Iron', 'Graphite dark', '#141618', '#1E2124', '#F2A541', '#5BC0BE'],
  ['blackout', 'Blackout', 'True black (OLED)', '#000000', '#111111', '#C6F432', '#38BDF8'],
  ['ember', 'Ember', 'Warm dark', '#1A1411', '#251C18', '#FF7A45', '#E9C46A'],
  ['deep-end', 'Deep End', 'Navy dark', '#0E1A28', '#16263A', '#4FC3F7', '#F78FB3'],
  ['afterhours', 'Afterhours', 'Synthwave dark', '#160F29', '#221A3D', '#FF4FA3', '#3DDBD9']
];
// Advanced options: off by default. Turning one off only hides it; logged data is kept and returns when switched back on.
const ADVANCED_LABELS = [
  ['subvariants', 'Subvariants', 'Finer breakdowns inside a variant (e.g. Barbell → Close-Grip, Wide-Grip). Added in the Library, picked when logging.'],
  ['machines', 'Machines', 'For variants named “Machine”: keep a list of the specific machines and pick which one you used.'],
  ['incline', 'Incline grade', 'For exercises with “Incline” in the name: log the bench angle in degrees or as a numbered setting, once per exercise.']
];
let SETTINGS = { ...DEFAULT_SETTINGS };
let META = { lastBackup: null, progressKey: null, chartMode: 'heaviest', theme: 'chalk', weekStart: 'mon', showStreak: true, calView: 'month', libTab: 'exercises',
  progTab: 'lifts', wRange: '3m', wLines: { actual: true, trend: true }, plaqueOn: true, plaqueSeen: false, lastVersion: null };
async function saveSettings() { await db.put('meta', { key: 'settings', value: SETTINGS }); }
async function saveMeta() { await db.put('meta', { key: 'meta', value: META }); }

const ROM_SCALE = [
  [1, 'Partial', 'Quarter reps or top-end only'],
  [2, 'Shortened', 'Roughly half reps; clearly short of full range at one end'],
  [3, 'Full', 'Textbook full range for that exercise'],
  [4, 'Extended', 'Past standard into a deeper stretch (deficits, extra-deep bottom position)'],
  [5, 'Maximal', 'As far as the joint allows; deepest stretch you can get']
];
const RPE_SCALE = [
  [10, 'Max effort', 'Nothing left. Could not do another rep.'],
  [9, 'Very hard', '1 rep left in the tank'],
  [8, 'Hard', '2 reps left'],
  [7, 'Challenging', '3 reps left'],
  [6, 'Moderate', '4 or more reps left'],
  ['1–5', 'Light', 'Warmup or easy effort']
];

// ---------- small helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = (n) => (n === null || n === undefined || n === '' ? '' : String(Math.round(n * 100) / 100));
const parseWeight = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
const parseInt10 = (v) => { const n = parseInt(v, 10); return isFinite(n) ? n : null; };
const parsePos = (v) => { const n = parseWeight(v); return n === null || n < 0 ? null : n; };
const shortDate = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
const longDate = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const localTimeValue = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
// v0.12: a workout can have no start time (e.g. typed in later from a paper log). Its date is kept at local noon.
const startTimeOf = (w) => (w.noTime ? '' : timeOf(w.date));
const noonOf = (y, m, d) => new Date(y, m, d, 12, 0, 0, 0).toISOString();
const localDateValue = (iso) => dayKey(new Date(iso));
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const activeVariants = (ex) => (ex ? ex.variants.filter((v) => !v.hidden) : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const clone = (v) => JSON.parse(JSON.stringify(v));
const isLift = (e) => e.kind !== 'cardio';
const liftEntries = (w) => w.entries.filter(isLift);
const withBack = (hash, back) => `${hash}?back=${encodeURIComponent(back)}`;

// The pieces of an exercise entry, respecting which levels are switched on in Settings.
function entryParts(e) {
  const ex = S.ex.get(e.exerciseId) || null;
  const v = ex && e.variantId && SETTINGS.variant ? ex.variants.find((x) => x.id === e.variantId) || null : null;
  const sv = v && e.subvariantId && SETTINGS.subvariants ? (v.subvariants || []).find((x) => x.id === e.subvariantId) || null : null;
  const mc = v && e.machineId && SETTINGS.machines ? (v.machines || []).find((x) => x.id === e.machineId) || null : null;
  return { ex, v, sv, mc };
}
// Full name: subvariant, variant, machine, exercise — e.g. "Close-Grip Barbell Bench Press".
const fullName = ({ ex, v, sv, mc }) => [sv && sv.name, v && v.name, mc && mc.name, ex ? ex.name : '(deleted exercise)'].filter(Boolean).join(' ');
function exLabel(entry) {
  const p = entryParts(entry);
  return { name: fullName(p), base: p.ex ? p.ex.name : '(deleted exercise)', parts: p };
}
// The unit for history, charts and PRs. Levels that are switched off collapse together.
const entryKey = (e) => [e.exerciseId, SETTINGS.variant ? e.variantId || '' : '', SETTINGS.variant && SETTINGS.subvariants ? e.subvariantId || '' : '', SETTINGS.variant && SETTINGS.machines ? e.machineId || '' : ''].join('|');
const normKey = (k) => { const p = String(k || '').split('|'); while (p.length < 4) p.push(''); return p.slice(0, 4).join('|'); };
// Incline grade (v0.10): shown when the setting is on and a visible name level has the word "incline".
const isInclineEntry = (e) => {
  if (!SETTINGS.incline || !isLift(e)) return false;
  const { ex, v, sv, mc } = entryParts(e);
  return [ex, v, sv, mc].some((x) => x && hasInclineWord(x.name));
};
const inclineText = (inc) => (!inc || inc.value === null ? '' : inc.unit === 'setting' ? `Setting ${fmtNum(inc.value)}` : `${fmtNum(inc.value)}°`);
const inclineShown = (e) => (isInclineEntry(e) ? inclineText(e.incline) : '');
// The grade from the last time this exact lift was logged (falls back to the same history key).
function lastIncline(e, excludeId) {
  const same = (x) => x.exerciseId === e.exerciseId && (x.variantId || null) === (e.variantId || null)
    && (x.subvariantId || null) === (e.subvariantId || null) && (x.machineId || null) === (e.machineId || null);
  const key = entryKey(e);
  let loose = null;
  for (const w of sortedWorkouts()) {
    if (w.id === excludeId) continue;
    for (const x of liftEntries(w)) {
      if (!x.incline || x.incline.value === null) continue;
      if (same(x)) return { ...x.incline };
      if (!loose && entryKey(x) === key) loose = { ...x.incline };
    }
  }
  return loose;
}
const actName = (entry) => { const a = S.act.get(entry.activityId); return a ? a.name : '(deleted activity)'; };
const entryName = (e) => (isLift(e) ? exLabel(e).name : actName(e));
const isWarmup = (set) => set.types.includes('Warmup');
const isBlank = (set) => set.weight === null && set.reps === null;
function sortedWorkouts() { return [...S.wo.values()].sort((a, b) => b.date.localeCompare(a.date)); }
function inProgress() { return sortedWorkouts().find((w) => !w.endedAt); }

// ============================================================
// Hidden unlock: the golden plaque. Not mentioned anywhere until it's earned.
// Earned while every rep in history adds up to 1,000,000 lb or more (weight × reps, including warmups,
// drops, myo-rep mini-sets and forced reps) in finished workouts. Worked out from the data each time, never stored, so
// deleting or fixing sets can take it away again.
// ============================================================
const PLAQUE_LB = 1000000;
// Every weighted piece of every lift set in finished workouts, oldest workout first: [weight, reps].
function liftPieces() {
  const out = [];
  const add = (w, r) => { if (w > 0 && r > 0) out.push([w, r]); };
  const done = [...S.wo.values()].filter((w) => w.endedAt) // finished workouts only, so the reveal lands when you tap Finish
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (const w of done) for (const e of w.entries) {
    if (!isLift(e)) continue;
    for (const s of e.sets) {
      add(s.weight, s.reps);
      (s.drops || []).forEach((d) => add(d.weight, d.reps));
      ((s.myo && s.myo.minis) || []).forEach((m) => add(s.weight, m.reps));
      if (s.force) add(s.weight, s.force.reps);
    }
  }
  return out;
}
function liftedTotal() { return liftPieces().reduce((t, [w, r]) => t + w * r, 0); }
// How many reps it took to reach 1,000,000 lb, counting rep by rep in the order they were lifted
// (the set that crosses the line counts only up to the rep that crossed it). Weighted reps only.
function repsToPlaque() {
  let t = 0, reps = 0;
  for (const [w, r] of liftPieces()) {
    const left = PLAQUE_LB - t;
    if (w * r >= left) return reps + Math.ceil(left / w);
    t += w * r; reps += r;
  }
  return null;
}
const plaqueUnlocked = () => liftedTotal() >= PLAQUE_LB;
const plaqueOn = () => META.plaqueOn !== false && META.plaqueSeen && plaqueUnlocked();
const plaqueTitle = (tag = 'h1') => `<${tag} class="gold-head"><span class="plaque"><span class="metal">Lift Log</span></span></${tag}>`;
// Shows the one-time reveal when the plaque is newly earned. If it's lost again, the reveal resets.
async function checkPlaque() {
  const on = plaqueUnlocked();
  if (!on && META.plaqueSeen) { META.plaqueSeen = false; await saveMeta(); return; }
  if (!on || META.plaqueSeen) return;
  META.plaqueSeen = true; META.plaqueOn = true; await saveMeta();
  if (['', '#', '#/'].includes(location.hash)) renderHome();
  await choiceSheet('Golden plaque unlocked', `<span class="plaque-reveal">${plaqueTitle('span')}</span>
    You've lifted 1,000,000 lb across ${(repsToPlaque() || 0).toLocaleString()} reps. You're an animal.
    <em class="reveal-note">It's on your home screen now. You can turn it off in Settings.</em>`,
  [{ label: 'Nice', value: true, kind: 'primary' }]);
}

const touch = (o) => { o.updatedAt = nowIso(); return o; };
const saveWorkout = (w) => db.put('workouts', touch(w));
const saveExercise = (ex) => db.put('exercises', touch(ex));
const saveActivity = (a) => db.put('activities', touch(a));

// ============================================================
// Theme
// ============================================================
function applyTheme(id) {
  const t = THEMES.find((x) => x[0] === id) || THEMES[0];
  document.documentElement.dataset.theme = t[0];
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', t[3]);
  try { localStorage.setItem('liftlog-theme-' + ENV, t[0]); } catch (e) { /* optional */ }
}

// ============================================================
// Unsaved entries: boxes that only count once you press Add/Save are marked data-pending.
// Leaving the screen (or closing a pop-up) with something typed there asks first.
// Workouts save as you type, so they never trigger this.
// ============================================================
function pendingEntry(root) {
  return [...root.querySelectorAll('[data-pending]')].find((el) => el.value.trim() && el.value.trim() !== (el.defaultValue || '').trim()) || null;
}
// Redrawing the same screen keeps whatever was typed in those boxes.
function keepPending(render) {
  const hash = location.hash;
  const vals = [...app.querySelectorAll('[data-pending][id]')].map((el) => [el.id, el.value]);
  render();
  if (location.hash !== hash) return;
  for (const [id, v] of vals) { const el = document.getElementById(id); if (el && !el.value) el.value = v; }
}
async function okToLeave() {
  const el = pendingEntry(app);
  if (!el) return true;
  const leave = await choiceSheet('Leave without saving?', `You typed “${esc(el.value.trim())}” but didn't add it yet.`,
    [{ label: 'Stay and finish it', value: false, kind: 'primary' }, { label: 'Leave without it', value: true, kind: 'danger' }]);
  if (!leave) { el.focus(); return false; }
  return true;
}

// ============================================================
// Sheets (popups from the bottom of the screen)
// ============================================================
let sheetClose = null;
function openSheet(html, onClick, onInput, onDismiss, opts = {}) {
  closeSheet();
  const back = document.createElement('div');
  back.className = 'backdrop' + (opts.top ? ' top' : ''); // top: lists with a search box stay above the keyboard
  back.innerHTML = `<div class="sheet" role="dialog">${html}</div>`;
  document.body.appendChild(back);
  back.addEventListener('click', (e) => {
    if (e.target.closest('[data-discard]')) {
      const d = e.target.closest('[data-discard]').dataset.discard;
      back.querySelector('.discard-bar').remove();
      if (d === 'yes') { closeSheet(); if (onDismiss) onDismiss(); }
      return;
    }
    if (e.target === back) {
      const p = pendingEntry(back);
      if (p && !back.querySelector('.discard-bar')) { // typed something but didn't save: ask in place
        back.firstElementChild.insertAdjacentHTML('beforeend', `<div class="discard-bar"><span>Discard “${esc(p.value.trim())}”?</span>
          <button data-discard="no">Keep editing</button><button class="danger" data-discard="yes">Discard</button></div>`);
        return;
      }
      if (p) return;
      closeSheet(); if (onDismiss) onDismiss(); return;
    }
    const nav = e.target.closest('[data-nav]');
    if (nav) { closeSheet(); go(nav.dataset.nav); return; }
    if (onClick) onClick(e, back.firstElementChild);
  });
  if (onInput) back.addEventListener('input', (e) => onInput(e, back.firstElementChild));
  sheetClose = () => back.remove();
  return back.firstElementChild;
}
function closeSheet() { if (sheetClose) { sheetClose(); sheetClose = null; } }

function choiceSheet(title, body, buttons) {
  // buttons: [{ label, value, kind: 'primary'|'danger'|'' }] — resolves the tapped value, or null if dismissed
  return new Promise((resolve) => {
    openSheet(`<h3>${esc(title)}</h3>${body ? `<p class="muted sheet-body">${body}</p>` : ''}
      <div class="stack">${buttons.map((b, i) => `<button class="${b.kind || ''} block" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>`,
    (e) => { const b = e.target.closest('[data-i]'); if (!b) return; closeSheet(); resolve(buttons[+b.dataset.i].value); }, null, () => resolve(null));
  });
}
// A one-field text prompt. Resolves the trimmed text, or null if cancelled.
function inputSheet(title, value = '', placeholder = '') {
  return new Promise((resolve) => {
    const sh = openSheet(`<h3>${esc(title)}</h3><input id="sheet-input" data-pending value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="words">
      <div class="actions"><button data-a="no">Cancel</button><button class="primary" data-a="ok">Save</button></div>`,
    (e) => { const a = e.target.closest('[data-a]'); if (!a) return; const v = sh.querySelector('#sheet-input').value.trim(); closeSheet(); resolve(a.dataset.a === 'ok' && v ? v : null); },
    null, () => resolve(null), { top: true });
    const inp = sh.querySelector('#sheet-input');
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sh.querySelector('[data-a="ok"]').click(); } });
    inp.focus();
  });
}
function confirmSheet(message, okLabel = 'Delete') {
  return choiceSheet(message, '', [{ label: okLabel, value: true, kind: 'primary' }, { label: 'Cancel', value: false }]).then((v) => !!v);
}

function showScale(kind) {
  const rows = (kind === 'rom' ? ROM_SCALE : RPE_SCALE).map(([n, l, d]) => `<tr><td>${n}</td><td><b>${esc(l)}</b><br><span class="muted">${esc(d)}</span></td></tr>`).join('');
  const title = kind === 'rom' ? 'ROM — Range of Motion (1–5)' : 'RPE — Rate of Perceived Exertion';
  openSheet(`<h3>${title}</h3><table>${rows}</table><div class="actions"><button data-a="close">Close</button></div>`,
    (e) => { if (e.target.closest('[data-a]')) closeSheet(); });
}

// ============================================================
// Duplicate check (adding or renaming exercises, variants and activities)
// ============================================================
const KIND_WORD = { exercise: 'exercise', variant: 'variant', activity: 'activity', subvariant: 'subvariant', machine: 'machine' };
// Returns { action: 'use', item } | { action: 'create' } | { action: 'cancel' }
async function vetName(kind, name, { scope = null, selfId = null, mode = 'add' } = {}) {
  const pool = kind === 'exercise' ? [...S.ex.values()] : kind === 'variant' ? scope.variants : kind === 'subvariant' ? scope.subvariants
    : kind === 'machine' ? scope.machines : [...S.act.values()];
  const { exact, close } = findNameMatches(pool, name, selfId);
  const q = (s) => `“${s}”`;
  if (exact) {
    if (mode === 'rename') {
      await choiceSheet(`You already have ${q(exact.name)}`, `Pick a different name. If they're the same ${KIND_WORD[kind]}, use <b>Merge</b> to combine their history.`, [{ label: 'OK', value: true, kind: 'primary' }]);
      return { action: 'cancel' };
    }
    const v = await choiceSheet(exact.hidden ? `${q(exact.name)} is hidden` : `You already have ${q(exact.name)}`,
      exact.hidden ? 'It was hidden from your lists. Unhide it instead of making a duplicate?' : 'Use it instead of making a duplicate, so your history stays in one place.',
      [{ label: exact.hidden ? `Unhide and use ${q(exact.name)}` : `Use ${q(exact.name)}`, value: 'use', kind: 'primary' }, { label: 'Cancel', value: null }]);
    return v === 'use' ? { action: 'use', item: exact } : { action: 'cancel' };
  }
  if (close.length) {
    if (mode === 'rename') {
      const v = await choiceSheet(`${q(name)} looks like ${q(close[0].name)}`, `Keep the new name anyway? If they're the same ${KIND_WORD[kind]}, use Merge instead.`,
        [{ label: `Keep ${q(name)}`, value: 'create', kind: 'primary' }, { label: 'Undo rename', value: null }]);
      return v === 'create' ? { action: 'create' } : { action: 'cancel' };
    }
    const v = await choiceSheet('Did you mean…?', `You already have something similar to ${esc(q(name))}.`,
      [...close.map((c) => ({ label: `Use ${q(c.name)}${c.hidden ? ' (hidden)' : ''}`, value: c.id, kind: '' })),
        { label: `Create ${q(name)} anyway`, value: 'create', kind: 'primary' }, { label: 'Cancel', value: null }]);
    if (v === 'create') return { action: 'create' };
    if (v) return { action: 'use', item: close.find((c) => c.id === v) };
    return { action: 'cancel' };
  }
  return { action: 'create' };
}

// ============================================================
// Router  (#/view/id?back=<hash to return to>)
// ============================================================
let BACK = null;
function route() {
  closeSheet();
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  BACK = new URLSearchParams(query || '').get('back');
  const [view, id] = (path || '').split('/');
  if (view === 'workouts') return renderWorkouts();
  if (view === 'workout' && S.wo.has(id)) return renderWorkout(id);
  if (view === 'library') return renderLibrary();
  if (view === 'exercise' && S.ex.has(id)) return renderExerciseEdit(id);
  if (view === 'activity' && S.act.has(id)) return renderActivityEdit(id);
  if (view === 'progress') return renderProgress();
  if (view === 'summary' && S.wo.has(id)) return renderSummary(id);
  if (view === 'settings') return renderSettings();
  if (view === 'notes') return renderNotes();
  return renderHome();
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const onView = (prefix) => location.hash.startsWith(prefix);
window.addEventListener('hashchange', route);
let rzT; window.addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(() => { if (onView('#/progress')) renderProgress(); }, 150); });

function backTo(defHash, defLabel) {
  if (!BACK) return [defHash, defLabel];
  const h = BACK;
  const label = h === '#/' || h === '' ? 'Home' : h.startsWith('#/progress') ? 'Progress' : h.startsWith('#/workouts') ? 'Workouts'
    : h.startsWith('#/workout/') ? 'Workout' : h.startsWith('#/library') ? 'Library' : 'Back';
  return [h || '#/', label];
}
function topbar(title, backHash, backLabel = 'Back', right = '') {
  return `<header class="topbar"><div class="side">${backHash ? `<button class="ghost" data-nav="${esc(backHash)}">‹ ${esc(backLabel)}</button>` : ''}</div>
    <h1>${esc(title)}</h1><div class="side right">${right}</div></header>`;
}

// ============================================================
// Home
// ============================================================
let calOffset = 0;
function workoutsByDay() {
  const m = new Map();
  for (const w of [...S.wo.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const k = localDateValue(w.date);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(w);
  }
  return m;
}
// Kinds of activity in a workout. More than one (e.g. weights + cardio) shows as "Multiple".
// New workout types (stretching, …) only need adding here.
function workoutKinds(w) {
  const k = new Set(w.entries.map((e) => (isLift(e) ? 'weights' : 'cardio')));
  if (!k.size) k.add(w.type === 'cardio' ? 'cardio' : 'weights');
  return k;
}
const kindClass = (kinds) => (kinds.size > 1 ? '3' : kinds.has('cardio') ? '2' : '1');
const dotClass = (w) => 'd' + kindClass(workoutKinds(w));
function dots(list) {
  if (!list || !list.length) return '<span class="dots"></span>';
  const shown = list.slice(0, 3).map((w) => `<i class="dot ${dotClass(w)}"></i>`).join('');
  return `<span class="dots">${shown}${list.length > 3 ? '<b class="more-dots">+</b>' : ''}</span>`;
}
function weekLetters() {
  const base = META.weekStart === 'sun' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return base.map((l) => `<span class="cal-dow">${l}</span>`).join('');
}
function dayCell(d, byDay, today, extraClass = '') {
  const k = dayKey(d);
  const isToday = k === dayKey(today);
  const future = d > today && !isToday;
  return `<button class="cal-day${isToday ? ' today' : ''}${future ? ' future' : ''}${extraClass}" data-day="${k}"${future ? ' disabled' : ''} aria-label="${esc(d.toDateString())}">
    <span class="cal-num">${d.getDate()}</span>${dots(byDay.get(k))}</button>`;
}
function renderCalendar() {
  const today = new Date();
  const byDay = workoutsByDay();
  const view = ['week', 'month', 'year'].includes(META.calView) ? META.calView : 'month';
  let label = '', body = '';
  if (view === 'week') {
    const start = addDays(startOfWeek(today, META.weekStart), calOffset * 7);
    const end = addDays(start, 6);
    const sameMonth = start.getMonth() === end.getMonth();
    const yr = end.getFullYear() !== today.getFullYear() ? `, ${end.getFullYear()}` : '';
    label = `${start.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString([], sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}${yr}`;
    body = `<div class="cal-grid">${weekLetters()}${[0, 1, 2, 3, 4, 5, 6].map((i) => dayCell(addDays(start, i), byDay, today)).join('')}</div>`;
  } else if (view === 'month') {
    const first = new Date(today.getFullYear(), today.getMonth() + calOffset, 1);
    label = first.toLocaleDateString([], { month: 'long', ...(first.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
    const lead = Math.round((first - startOfWeek(first, META.weekStart)) / 86400000);
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<span></span>';
    for (let d = 1; d <= days; d++) cells += dayCell(new Date(first.getFullYear(), first.getMonth(), d), byDay, today);
    body = `<div class="cal-grid">${weekLetters()}${cells}</div>`;
  } else {
    const year = today.getFullYear() + calOffset;
    label = String(year);
    const jan1 = new Date(year, 0, 1), dec31 = new Date(year, 11, 31);
    let col = startOfWeek(jan1, META.weekStart);
    let cols = '', months = '', lastMonth = -1, ci = 0;
    while (col <= dec31) {
      let tiles = '';
      for (let i = 0; i < 7; i++) {
        const d = addDays(col, i);
        if (d.getFullYear() !== year) { tiles += '<span class="yt out"></span>'; continue; }
        const list = byDay.get(dayKey(d));
        const cls = list ? ' f' + kindClass(new Set(list.flatMap((w) => [...workoutKinds(w)]))) : '';
        const isToday = dayKey(d) === dayKey(today);
        const future = d > today && !isToday;
        tiles += future ? '<span class="yt future"></span>' : `<button class="yt${cls}${isToday ? ' today' : ''}" data-day="${dayKey(d)}" aria-label="${esc(d.toDateString())}"></button>`;
      }
      const m = addDays(col, 6).getFullYear() === year ? addDays(col, 6).getMonth() : 11;
      if (m !== lastMonth && (ci === 0 || addDays(col, 6).getDate() <= 7)) { months += `<span class="ym" style="grid-column:${ci + 1}">${esc(new Date(year, m, 1).toLocaleDateString([], { month: 'short' }))}</span>`; lastMonth = m; }
      cols += `<div class="ycol">${tiles}</div>`;
      col = addDays(col, 7); ci++;
    }
    body = `<div class="year-scroll" id="year-scroll"><div class="ymonths" style="grid-template-columns:repeat(${ci}, 13px)">${months}</div><div class="ygrid">${cols}</div></div>
      <div class="ylegend"><span><i class="yt f1"></i>Weights</span><span><i class="yt f2"></i>Cardio</span><span><i class="yt f3"></i>Multiple</span></div>`;
  }
  return `<section class="card cal">
    <div class="cal-head"><button class="ghost cal-arrow" data-act="cal-prev" aria-label="Previous">‹</button>
      <div class="cal-label">${esc(label)}</div>
      <button class="ghost cal-arrow" data-act="cal-next" aria-label="Next"${calOffset >= 0 ? ' disabled' : ''}>›</button></div>
    <div class="seg seg3 cal-seg" role="group" aria-label="Calendar view">
      ${['week', 'month', 'year'].map((v) => `<button data-act="cal-view" data-view="${v}" class="${view === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}
    </div>${body}</section>`;
}
function streakBadge() {
  if (!META.showStreak) return '';
  const dates = [...S.wo.values()].filter((w) => w.entries.length).map((w) => w.date);
  const { weeks, thisWeekDone } = weeklyStreak(dates, META.weekStart);
  const sub = weeks === 0 ? 'Log one workout this week to start one' : thisWeekDone ? 'This week is done ✓' : 'Log a workout this week to keep it going';
  return `<button class="streak" data-act="streak"><span class="streak-n">${weeks}</span><span class="grow"><b>week streak</b><small>${esc(sub)}</small></span><span class="chev">›</span></button>`;
}
// Home weigh-in: a quick form with a reminder until today's weigh-in is in, then a one-line summary.
function weighCard() {
  if (!SETTINGS.weighHome) return '';
  const t = weighByDate(todayKey());
  if (t) return `<button class="weigh-done" data-act="weigh-open"><span class="grow">Weigh-in · <b>${fmtNum(t.weight)} lb</b> today ✓</span><span class="chev">›</span></button>`;
  return `<section class="card weigh-card"><div class="weigh-title"><b>Weigh in</b><span class="faint small">You haven't weighed in today</span></div>
    <div class="weigh-row"><input id="hw-w" data-pending class="num" inputmode="decimal" placeholder="lb" autocomplete="off" aria-label="Weight in lb">
      <input id="hw-d" type="date" value="${todayKey()}" max="${todayKey()}" aria-label="Date">
      <button class="primary" data-act="weigh-save">Save</button></div><div id="hw-err" class="err small"></div></section>`;
}
function renderHome() { keepPending(() => renderHomeNow()); }
function renderHomeNow() {
  const cur = inProgress();
  const scrollYear = META.calView === 'year';
  app.innerHTML = `
    <div class="home-head${plaqueOn() ? ' gold' : ''}">${plaqueOn() ? plaqueTitle() : '<h1>Lift Log</h1>'}<span>${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</span></div>
    <main class="home">
      ${renderCalendar()}
      ${streakBadge()}
      ${weighCard()}
      ${cur ? `<button class="banner" data-nav="${esc(withBack('#/workout/' + cur.id, '#/'))}">Continue workout<small>${esc(cur.name || (cur.type === 'cardio' ? 'Cardio' : 'Workout'))} · ${plural(cur.entries.length, cur.type === 'cardio' ? 'entry' : 'exercise').replace('entrys', 'entries')}</small></button>` : ''}
      <button class="primary block start-btn" data-act="start-workout">Start workout</button>
      <nav class="nav-row">
        <button class="nav-tile" data-nav="#/progress"><span class="glyph" aria-hidden="true">📈</span>Progress</button>
        <button class="nav-tile" data-nav="#/workouts"><span class="glyph" aria-hidden="true">🗓️</span>Workouts</button>
        <button class="nav-tile" data-nav="#/library"><span class="glyph" aria-hidden="true">📚</span>Library</button>
        <button class="nav-tile" data-nav="#/settings"><span class="glyph" aria-hidden="true">⚙️</span>Settings</button>
      </nav>
    </main>`;
  if (scrollYear) {
    // open on the newest week: today's column for this year, December for past years
    const ys = document.getElementById('year-scroll');
    const t = ys && ys.querySelector('.yt.today');
    if (ys) ys.scrollLeft = t ? Math.max(0, t.parentElement.offsetLeft - ys.clientWidth + 48) : ys.scrollWidth;
  }
}
function openDaySheet(key) {
  const list = (workoutsByDay().get(key) || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const title = date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(y !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  const row = (w) => `<button class="list-item" data-nav="${esc(withBack('#/workout/' + w.id, '#/'))}"><i class="dot ${dotClass(w)}"></i><div class="grow"><div class="title">${esc(w.name || (w.type === 'cardio' ? 'Cardio' : 'Workout'))}${w.endedAt ? '' : ' <span class="pill">In progress</span>'}</div>
    <div class="sub">${esc([startTimeOf(w), w.entries.map(entryName).join(', ')].filter(Boolean).join(' · '))}</div></div><span class="chev">›</span></button>`;
  openSheet(`<h3>${esc(title)}</h3>${list.length ? list.map(row).join('') : '<p class="muted">No workouts this day.</p>'}
    <div class="actions"><button data-a="log">+ Log a workout on this day</button></div>`,
  (e) => { if (e.target.closest('[data-a="log"]')) openStartSheet(date); });
}
function openStartSheet(onDate) {
  const cur = inProgress();
  if (cur) {
    return choiceSheet('You have a workout in progress', 'Finish it before starting another, so nothing gets mixed up.',
      [{ label: 'Continue it', value: 'go', kind: 'primary' }, { label: 'Cancel', value: null }]).then((v) => { if (v) go(withBack('#/workout/' + cur.id, '#/')); });
  }
  const when = onDate ? onDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : '';
  return choiceSheet(onDate ? `New workout · ${when}` : 'New workout', 'What kind of workout?',
    [{ label: '🏋️  Weights', value: 'weights', kind: 'primary' }, { label: '🏃  Cardio', value: 'cardio', kind: 'primary alt' }, { label: 'Cancel', value: null }])
    .then((type) => { if (type) startWorkout(type, onDate); });
}

// ============================================================
// Workouts list
// ============================================================
function renderWorkouts() {
  const cur = inProgress();
  const past = sortedWorkouts().filter((w) => w.endedAt);
  const item = (w) => `<button class="list-item" data-nav="#/workout/${esc(w.id)}"><i class="dot ${dotClass(w)}"></i><div class="grow"><div class="title">${esc(w.name || (w.type === 'cardio' ? 'Cardio' : 'Workout'))}</div>
      <div class="sub">${esc([longDate(w.date), startTimeOf(w), w.entries.map(entryName).join(', ')].filter(Boolean).join(' · '))}</div></div><span class="chev">›</span></button>`;
  app.innerHTML = topbar('Workouts', '#/', 'Home') + `<main>
    ${cur ? `<button class="banner" style="margin:0 0 12px;width:100%" data-nav="#/workout/${esc(cur.id)}">Continue workout<small>${esc(cur.name || 'Workout')} · started ${esc(longDate(cur.date))}${cur.noTime ? '' : ' at ' + esc(timeOf(cur.date))}</small></button>`
          : `<button class="primary block" data-act="start-workout" style="padding:14px;margin-bottom:12px">Start workout</button>`}
    <div class="section-label">History</div>
    ${past.length ? past.map(item).join('') : '<div class="empty">No finished workouts yet.</div>'}
  </main>`;
}

async function startWorkout(type, onDate) {
  let date = new Date();
  if (onDate && dayKey(onDate) !== dayKey(date)) { const d = new Date(onDate); d.setHours(date.getHours(), date.getMinutes(), 0, 0); date = d; }
  const w = normalizeWorkout({ id: db.uid(), type, name: '', date: date.toISOString(), endedAt: null, entries: [] });
  S.wo.set(w.id, w);
  await saveWorkout(w);
  go(withBack('#/workout/' + w.id, '#/'));
}

// ============================================================
// Workout screen
// ============================================================
let curWorkoutId = null;
const curWorkout = () => S.wo.get(curWorkoutId);

function renderWorkout(id, focusSel) {
  curWorkoutId = id;
  const w = S.wo.get(id);
  const scroll = window.scrollY;
  const [bh, bl] = backTo('#/workouts', 'Workouts');
  const cardio = w.type === 'cardio';
  app.innerHTML = topbar(w.endedAt ? (cardio ? 'Cardio' : 'Workout') : 'In progress', bh, bl) + `<main>
    <div class="wo-head">
      <input class="wo-name" data-wfield="name" value="${esc(w.name)}" placeholder="${cardio ? 'Name (optional)' : 'Workout name (optional)'}" autocomplete="off">
      <label class="wo-when">Date<input data-wfield="date" type="date" value="${localDateValue(w.date)}"></label>
      <label class="wo-when"><span class="wo-when-top">Start time${w.noTime ? '' : '<button type="button" class="wo-clear" data-act="clear-time" aria-label="Clear start time">Clear</button>'}</span><input data-wfield="time" type="time" value="${w.noTime ? '' : localTimeValue(w.date)}"></label>
    </div>
    ${w.entries.map((e, i) => (isLift(e) ? entryCard(w, e, i) : cardioCard(w, e))).join('')}
    ${cardio ? '<button class="block" data-act="add-cardio" style="padding:14px">+ Add cardio</button>'
      : `<button class="block" data-act="add-exercise" style="padding:14px">+ Add exercise</button>
         <button class="block ghost-outline" data-act="add-cardio" style="margin-top:8px">+ Add cardio</button>`}
    ${w.endedAt ? `<button class="block" data-nav="${esc(withBack('#/summary/' + w.id, '#/workout/' + w.id))}" style="padding:14px;margin-top:12px">View summary</button>`
      : `<button class="primary block" data-act="finish" style="padding:14px;margin-top:12px">Finish workout</button>`}
    <button class="ghost danger block" data-act="delete-workout" style="margin-top:20px">Delete workout</button>
  </main>`;
  if (focusSel) {
    const el = app.querySelector(focusSel);
    if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); return; }
  }
  window.scrollTo(0, scroll);
}

function rerenderEntry(entryId, focusSel) {
  const w = curWorkout();
  const idx = w.entries.findIndex((e) => e.id === entryId);
  const old = app.querySelector(`[data-entry="${entryId}"]`);
  if (idx < 0 || !old) return renderWorkout(w.id, focusSel);
  const tmp = document.createElement('div');
  const e = w.entries[idx];
  tmp.innerHTML = isLift(e) ? entryCard(w, e, idx) : cardioCard(w, e);
  old.replaceWith(tmp.firstElementChild);
  if (focusSel) { const el = app.querySelector(focusSel); if (el) el.focus(); }
}

function entryCard(w, e) {
  const { base, parts } = exLabel(e);
  const mods = [parts.sv, parts.v, parts.mc].filter(Boolean).map((x) => x.name).join(' ');
  let workNo = 0;
  const sets = e.sets.map((s) => setRow(e, s, isWarmup(s) ? 'W' : String(++workNo))).join('');
  return `<section class="card entry" data-entry="${esc(e.id)}">
    <div class="entry-head"><h2>${mods ? `<span class="variant">${esc(mods)}</span> ` : ''}${esc(base)}</h2>
      <button data-act="entry-menu" aria-label="Exercise options">⋯</button></div>
    ${isInclineEntry(e) ? inclineRow(e) : ''}
    ${SETTINGS.history ? historyPanel(w, e) : ''}
    ${SETTINGS.rom || SETTINGS.rpe ? `<div class="legend">${SETTINGS.rom ? '<button data-act="scale" data-kind="rom">ROM ⓘ</button>' : ''}${SETTINGS.rpe ? '<button data-act="scale" data-kind="rpe">RPE ⓘ</button>' : ''}</div>` : ''}
    ${sets || '<div class="faint small" style="padding:6px 0">No sets yet.</div>'}
    <button class="block add-set" data-act="add-set">+ Add set</button>
    ${SETTINGS.notes ? `<textarea class="note" data-field="note" rows="1" placeholder="Notes">${esc(e.note)}</textarea>` : ''}
  </section>`;
}

function inclineRow(e) {
  const unit = e.incline ? e.incline.unit : 'deg';
  const val = e.incline && e.incline.value !== null ? fmtNum(e.incline.value) : '';
  return `<div class="incline-row"><span class="incline-lbl">Incline</span>
      <input class="num" data-field="incline" inputmode="decimal" value="${esc(val)}" placeholder="${unit === 'setting' ? '#' : '°'}" aria-label="Incline ${unit === 'setting' ? 'setting number' : 'degrees'}" autocomplete="off">
      <div class="seg seg-inline" role="group" aria-label="Incline unit">
        <button data-act="incline-unit" data-unit="deg" class="${unit === 'deg' ? 'on' : ''}">Degrees</button>
        <button data-act="incline-unit" data-unit="setting" class="${unit === 'setting' ? 'on' : ''}">Setting #</button></div></div>`;
}

function cardioCard(w, e) {
  return `<section class="card entry cardio" data-entry="${esc(e.id)}">
    <div class="entry-head"><h2><i class="dot d2"></i> ${esc(actName(e))}</h2><button data-act="entry-menu" aria-label="Cardio options">⋯</button></div>
    <div class="cardio-grid">
      <label>Minutes *<input class="num" data-field="minutes" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(e.minutes)}" placeholder="min" autocomplete="off"></label>
      <label>Miles<input class="num" data-field="miles" inputmode="decimal" value="${fmtNum(e.miles)}" placeholder="mi" autocomplete="off"></label>
      <label>Calories<input class="num" data-field="calories" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(e.calories)}" placeholder="cal" autocomplete="off"></label>
    </div>
    <div class="faint small" style="margin-top:6px">* required</div>
    ${SETTINGS.notes ? `<textarea class="note" data-field="note" rows="1" placeholder="Notes">${esc(e.note)}</textarea>` : ''}
  </section>`;
}

function opts(max, val, start = 1) {
  let h = `<option value="">–</option>`;
  for (let i = start; i <= max; i++) h += `<option value="${i}"${val === i ? ' selected' : ''}>${i}</option>`;
  return h;
}

function setRow(e, s, label) {
  const types = s.types.length ? s.types.map((t) => `<span class="chip">${esc(t)}</span>`).join('') : 'Set type ▾';
  const metaParts = [];
  const cols = [];
  if (SETTINGS.setTypes) { metaParts.push(`<button class="type-btn${s.types.length ? '' : ' none'}" data-act="types">${types}</button>`); cols.push('minmax(0, 1fr)'); }
  else cols.push('minmax(0, 1fr)');
  if (SETTINGS.rom) { metaParts.push(`<label>ROM<select data-field="rom" aria-label="ROM">${opts(5, s.rom)}</select></label>`); cols.push('76px'); }
  if (SETTINGS.rpe) { metaParts.push(`<label>RPE<select data-field="rpe" aria-label="RPE">${opts(10, s.rpe)}</select></label>`); cols.push('76px'); }
  if (!SETTINGS.setTypes && metaParts.length) metaParts.unshift('<span></span>');
  const meta = metaParts.length ? `<div class="set-meta" style="grid-template-columns:${cols.join(' ')}">${metaParts.join('')}</div>` : '';
  let sub = '';
  if (SETTINGS.setTypes && s.types.includes('Drop Set')) {
    sub += `<div class="sub-rows">${s.drops.map((d, i) => `<div class="sub-row" data-drop="${i}">
        <span class="lbl">Drop ${i + 1}</span>
        <button class="pm" data-act="flip" aria-label="Plus or minus">±</button>
        <input class="num" data-field="drop-weight" inputmode="decimal" value="${fmtNum(d.weight)}" placeholder="lb" autocomplete="off">
        <span class="x">×</span>
        <input class="num" data-field="drop-reps" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(d.reps)}" placeholder="reps" autocomplete="off">
        <button class="rm" data-act="rm-drop" aria-label="Remove drop">✕</button></div>`).join('')}
      <button class="sub-add" data-act="add-drop">+ Add drop</button></div>`;
  }
  if (SETTINGS.setTypes && s.types.includes('Myo-rep Match')) {
    sub += `<div class="sub-rows"><div class="myo-line">Target <input data-field="myo-target" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(s.myo.target)}" placeholder="–" autocomplete="off">
        <span class="myo-total" data-myo-total>${esc(myoSummary(s))}</span></div>
      <div class="minis">${s.myo.minis.map((m, i) => `<span class="mini" data-mini="${i}">+<input data-field="mini-reps" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(m.reps)}" placeholder="reps" autocomplete="off"><button class="rm" data-act="rm-mini" aria-label="Remove mini-set">✕</button></span>`).join('')}
        <button class="sub-add" data-act="add-mini">+ Add mini-set</button></div></div>`;
  }
  if (SETTINGS.setTypes && s.types.includes('Force Reps')) {
    sub += `<div class="sub-rows"><div class="myo-line">+ forced reps <input data-field="force-reps" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(s.force ? s.force.reps : null)}" placeholder="reps" autocomplete="off">
      <span class="faint small">same weight, with a spotter</span></div></div>`;
  }
  return `<div class="set" data-set="${esc(s.id)}">
    <div class="set-main">
      <span class="set-no${label === 'W' ? ' warm' : ''}">${label}</span>
      <button class="pm" data-act="flip" aria-label="Plus or minus">±</button>
      <input class="num" data-field="weight" inputmode="decimal" value="${fmtNum(s.weight)}" placeholder="lb" autocomplete="off">
      <span class="x">×</span>
      <input class="num" data-field="reps" inputmode="numeric" pattern="[0-9]*" value="${fmtNum(s.reps)}" placeholder="reps" autocomplete="off">
      <button class="more" data-act="set-menu" aria-label="Set options">⋯</button>
    </div>
    ${meta}${sub}
  </div>`;
}

function myoSummary(s) {
  const base = s.reps ?? 0;
  const minis = s.myo.minis.map((m) => m.reps ?? 0);
  const total = base + minis.reduce((a, b) => a + b, 0);
  const expr = [base, ...minis].join(' + ');
  return `${expr} = ${total}${s.myo.target ? ' / ' + s.myo.target : ''}`;
}
function updateMyoTotal(setEl, s) {
  const el = setEl.querySelector('[data-myo-total]');
  if (!el) return;
  el.textContent = myoSummary(s);
  const total = (s.reps ?? 0) + s.myo.minis.reduce((a, b) => a + (b.reps ?? 0), 0);
  el.classList.toggle('hit', !!s.myo.target && total >= s.myo.target);
}

// "Last 3 sessions" for this exercise + variant (working sets only, plus notes)
function formatSet(s) {
  const wr = (w, r) => `${w === null ? '–' : fmtNum(w) + ' lb'} × ${r === null ? '–' : fmtNum(r)}`;
  let t = wr(s.weight, s.reps);
  if (SETTINGS.setTypes && s.types.includes('Drop Set')) s.drops.forEach((d) => { if (d.weight !== null || d.reps !== null) t += ` → ${wr(d.weight, d.reps)}`; });
  if (SETTINGS.setTypes && s.types.includes('Myo-rep Match')) { const m = s.myo.minis.map((x) => x.reps).filter((x) => x !== null); if (m.length) t += ' +' + m.join('+'); }
  if (SETTINGS.setTypes && s.types.includes('Force Reps') && s.force && s.force.reps) t += ` +${s.force.reps}F`;
  if (SETTINGS.rpe && s.rpe) t += ` @${s.rpe}`;
  return t;
}
function historyFor(key, excludeId, beforeIso, limit = 3) {
  const out = [];
  for (const w of sortedWorkouts()) {
    if (w.id === excludeId || (beforeIso && w.date > beforeIso)) continue;
    const entries = liftEntries(w).filter((e) => entryKey(e) === key);
    if (!entries.length) continue;
    const sets = entries.flatMap((e) => e.sets).filter((s) => !isWarmup(s) && !isBlank(s));
    const notes = SETTINGS.notes ? entries.map((e) => e.note).filter(Boolean) : [];
    if (!sets.length && !notes.length) continue;
    const inc = entries.map(inclineShown).find(Boolean) || '';
    out.push({ id: w.id, date: w.date, sets, notes, inc });
    if (out.length >= limit) break;
  }
  return out;
}
function historyPanel(w, e) {
  const h = historyFor(entryKey(e), w.id, w.date);
  if (!h.length) return `<div class="history faint">No previous sessions yet.</div>`;
  const back = '#/workout/' + w.id;
  return `<div class="history">${h.map((x) => `<button class="h-row" data-nav="${esc(withBack('#/workout/' + x.id, back))}"><span class="h-date">${esc(shortDate(x.date))}</span>${x.inc ? ` <span class="h-inc">${esc(x.inc)}</span>` : ''} ${esc(x.sets.map(formatSet).join(', ') || '—')}
    ${x.notes.map((n) => `<span class="h-note">“${esc(n)}”</span>`).join('')}</button>`).join('')}</div>`;
}

// ---------- finding what was tapped ----------
function ctx(el) {
  const w = curWorkout();
  const entryEl = el.closest('[data-entry]');
  const entry = entryEl ? w.entries.find((x) => x.id === entryEl.dataset.entry) : null;
  const setEl = el.closest('[data-set]');
  const set = entry && entry.sets && setEl ? entry.sets.find((x) => x.id === setEl.dataset.set) : null;
  const dropEl = el.closest('[data-drop]');
  const miniEl = el.closest('[data-mini]');
  return { w, entry, set, setEl, drop: dropEl ? +dropEl.dataset.drop : null, mini: miniEl ? +miniEl.dataset.mini : null };
}

function newSet() { return { id: db.uid(), weight: null, reps: null, types: [], rom: null, rpe: null, drops: [], myo: { target: null, minis: [] }, force: null }; }

function autoMyoTarget(entry, set) {
  const i = entry.sets.indexOf(set);
  for (let j = i - 1; j >= 0; j--) {
    const p = entry.sets[j];
    if (!isWarmup(p) && p.reps !== null) return p.reps;
  }
  return null;
}

// typing in a field: update the data and save immediately (no Save button needed)
function onWorkoutInput(el) {
  const c = ctx(el);
  const f = el.dataset.field;
  const v = el.value;
  if (el.dataset.wfield === 'name') { c.w.name = v; }
  else if (el.dataset.wfield === 'date') {
    if (!v) return;
    const [y, m, d] = v.split('-').map(Number);
    const old = new Date(c.w.date);
    c.w.date = c.w.noTime ? noonOf(y, m - 1, d) : new Date(y, m - 1, d, old.getHours(), old.getMinutes()).toISOString();
  }
  else if (el.dataset.wfield === 'time') {
    const d = new Date(c.w.date);
    if (!v) { // the time box was emptied (iPhone's own Clear): no start time
      if (c.w.noTime) return;
      c.w.noTime = true; c.w.date = noonOf(d.getFullYear(), d.getMonth(), d.getDate());
      const b = el.closest('.wo-when').querySelector('.wo-clear'); if (b) b.remove();
    } else {
      const [hh, mm] = v.split(':').map(Number);
      d.setHours(hh, mm, 0, 0);
      c.w.date = d.toISOString();
      if (c.w.noTime) {
        c.w.noTime = false;
        const top = el.closest('.wo-when').querySelector('.wo-when-top');
        if (top && !top.querySelector('.wo-clear')) top.insertAdjacentHTML('beforeend', '<button type="button" class="wo-clear" data-act="clear-time" aria-label="Clear start time">Clear</button>');
      }
    }
  }
  else if (f === 'note' && c.entry) { c.entry.note = v; }
  else if (f === 'incline' && c.entry && isLift(c.entry)) {
    const unit = c.entry.incline ? c.entry.incline.unit : 'deg';
    const val = inclineValue(v, unit);
    el.classList.toggle('missing', v.trim() !== '' && val === null); // out of range or not a number: not saved
    c.entry.incline = { value: val, unit };
  }
  else if (c.entry && !isLift(c.entry)) {
    if (f === 'minutes') c.entry.minutes = parsePos(v) === null ? null : Math.round(parsePos(v));
    else if (f === 'miles') c.entry.miles = parsePos(v);
    else if (f === 'calories') c.entry.calories = parsePos(v) === null ? null : Math.round(parsePos(v));
    else return;
    el.classList.remove('missing');
  }
  else if (c.set) {
    const s = c.set;
    if (f === 'weight') s.weight = parseWeight(v);
    else if (f === 'reps') s.reps = parseInt10(v);
    else if (f === 'rom') s.rom = parseInt10(v);
    else if (f === 'rpe') s.rpe = parseInt10(v);
    else if (f === 'drop-weight') s.drops[c.drop].weight = parseWeight(v);
    else if (f === 'drop-reps') s.drops[c.drop].reps = parseInt10(v);
    else if (f === 'myo-target') s.myo.target = parseInt10(v);
    else if (f === 'mini-reps') s.myo.minis[c.mini].reps = parseInt10(v);
    else if (f === 'force-reps') { s.force = s.force || { id: db.uid(), reps: null }; s.force.reps = parseInt10(v); }
    if (s.types.includes('Myo-rep Match')) updateMyoTotal(c.setEl, s);
  } else return;
  saveWorkout(c.w);
}

async function onWorkoutAction(act, el) {
  const c = ctx(el);
  const w = c.w;
  switch (act) {
    case 'add-exercise': return openPicker('exercise');
    case 'add-cardio': return openPicker('activity');
    case 'add-set': {
      const s = newSet();
      c.entry.sets.push(s);
      await saveWorkout(w);
      return rerenderEntry(c.entry.id, `[data-set="${s.id}"] [data-field="weight"]`);
    }
    case 'flip': {
      const input = el.parentElement.querySelector('input[data-field$="weight"]');
      const v = input.value.trim();
      input.value = v.startsWith('-') ? v.slice(1) : '-' + v;
      input.focus();
      onWorkoutInput(input);
      return;
    }
    case 'scale': return showScale(el.dataset.kind);
    case 'types': return openTypes(c.entry, c.set);
    case 'add-drop': c.set.drops.push({ id: db.uid(), weight: null, reps: null }); await saveWorkout(w);
      return rerenderEntry(c.entry.id, `[data-set="${c.set.id}"] [data-drop="${c.set.drops.length - 1}"] [data-field="drop-weight"]`);
    case 'rm-drop': c.set.drops.splice(c.drop, 1); await saveWorkout(w); return rerenderEntry(c.entry.id);
    case 'add-mini': c.set.myo.minis.push({ id: db.uid(), reps: null }); await saveWorkout(w);
      return rerenderEntry(c.entry.id, `[data-set="${c.set.id}"] [data-mini="${c.set.myo.minis.length - 1}"] input`);
    case 'rm-mini': c.set.myo.minis.splice(c.mini, 1); await saveWorkout(w); return rerenderEntry(c.entry.id);
    case 'set-menu': return openSetMenu(c.entry, c.set);
    case 'entry-menu': return openEntryMenu(c.entry);
    case 'incline-unit': {
      const unit = el.dataset.unit === 'setting' ? 'setting' : 'deg';
      const input = el.closest('.incline-row').querySelector('[data-field="incline"]');
      c.entry.incline = { value: inclineValue(input.value, unit), unit };
      await saveWorkout(w);
      return rerenderEntry(c.entry.id);
    }
    case 'finish': return finishWorkout(w);
    case 'clear-time': { // no start time (logging an old workout): no duration either
      const d = new Date(w.date);
      w.noTime = true; w.date = noonOf(d.getFullYear(), d.getMonth(), d.getDate());
      await saveWorkout(w);
      return renderWorkout(w.id);
    }
    case 'delete-workout':
      if (await confirmSheet('Delete this whole workout? This cannot be undone.')) {
        S.wo.delete(w.id); await db.remove('workouts', w.id); go('#/workouts');
      }
      return;
  }
}

function openTypes(entry, set) {
  const html = () => `<h3>Set type</h3><p class="muted small" style="margin:-6px 0 12px">Pick any that apply.</p>
    ${SET_TYPES.map((t) => `<button class="opt${set.types.includes(t) ? ' on' : ''}" data-t="${esc(t)}"><span>${esc(t)}</span><span class="tick">${set.types.includes(t) ? '✓' : ''}</span></button>`).join('')}
    <div class="actions"><button class="primary" data-a="done">Done</button></div>`;
  openSheet(html(), (e, sh) => {
    const b = e.target.closest('[data-t]');
    if (b) {
      const t = b.dataset.t;
      if (set.types.includes(t)) set.types = set.types.filter((x) => x !== t);
      else {
        set.types = SET_TYPES.filter((x) => x === t || set.types.includes(x));
        if (t === 'Drop Set' && !set.drops.length) set.drops.push({ id: db.uid(), weight: null, reps: null });
        if (t === 'Myo-rep Match') {
          if (set.myo.target === null) set.myo.target = autoMyoTarget(entry, set);
          if (!set.myo.minis.length) set.myo.minis.push({ id: db.uid(), reps: null });
        }
        if (t === 'Force Reps' && !set.force) set.force = { id: db.uid(), reps: null };
      }
      saveWorkout(curWorkout());
      sh.innerHTML = html();
      return;
    }
    if (e.target.closest('[data-a="done"]')) { closeSheet(); rerenderEntry(entry.id); }
  }, null, () => rerenderEntry(entry.id));
}

function openSetMenu(entry, set) {
  openSheet(`<h3>Set options</h3><button class="opt danger" data-a="del">Delete set</button><div class="actions"><button data-a="close">Cancel</button></div>`,
    async (e) => {
      const a = e.target.closest('[data-a]'); if (!a) return;
      closeSheet();
      if (a.dataset.a === 'del') { entry.sets = entry.sets.filter((s) => s !== set); await saveWorkout(curWorkout()); rerenderEntry(entry.id); }
    });
}

function openEntryMenu(entry) {
  const w = curWorkout();
  const i = w.entries.indexOf(entry);
  openSheet(`<h3>${esc(entryName(entry))}</h3>
    ${i > 0 ? '<button class="opt" data-a="up">Move up</button>' : ''}
    ${i < w.entries.length - 1 ? '<button class="opt" data-a="down">Move down</button>' : ''}
    ${isLift(entry) ? `<button class="opt" data-a="change">${SETTINGS.variant ? 'Change exercise or variant' : 'Change exercise'}</button>` : ''}
    <button class="opt danger" data-a="remove">Remove from workout</button>
    <div class="actions"><button data-a="close">Cancel</button></div>`,
    async (e) => {
      const a = e.target.closest('[data-a]'); if (!a) return;
      closeSheet();
      if (a.dataset.a === 'change') return openChangePicker(entry);
      if (a.dataset.a === 'up' || a.dataset.a === 'down') {
        const j = a.dataset.a === 'up' ? i - 1 : i + 1;
        [w.entries[i], w.entries[j]] = [w.entries[j], w.entries[i]];
        await saveWorkout(w); renderWorkout(w.id);
      } else if (a.dataset.a === 'remove') {
        const hasData = isLift(entry) ? entry.sets.some((s) => !isBlank(s)) || entry.note : entry.minutes !== null || entry.miles !== null || entry.calories !== null || entry.note;
        if (hasData && !(await confirmSheet(`Remove ${isLift(entry) ? 'this exercise and its sets' : 'this cardio entry'} from the workout?`, 'Remove'))) return;
        w.entries = w.entries.filter((x) => x !== entry);
        await saveWorkout(w); renderWorkout(w.id);
      }
    });
}

// Clears data left behind by set types that were switched off, so exports match what's shown.
function tidySet(s) {
  if (!s.types.includes('Drop Set')) s.drops = [];
  s.drops = s.drops.filter((d) => d.weight !== null || d.reps !== null);
  if (!s.types.includes('Myo-rep Match')) s.myo = { target: null, minis: [] };
  s.myo.minis = s.myo.minis.filter((m) => m.reps !== null);
  if (!s.types.includes('Force Reps') || !s.force || s.force.reps === null) s.force = null;
}
async function finishWorkout(w) {
  const blankCardio = (e) => e.minutes === null && e.miles === null && e.calories === null && !e.note;
  const missing = w.entries.find((e) => !isLift(e) && !blankCardio(e) && e.minutes === null);
  if (missing) {
    await choiceSheet(`Add minutes for ${actName(missing)}`, 'Minutes are required for cardio. Fill them in, or remove the entry.', [{ label: 'OK', value: true, kind: 'primary' }]);
    const el = app.querySelector(`[data-entry="${missing.id}"] [data-field="minutes"]`);
    if (el) { el.classList.add('missing'); el.focus(); el.scrollIntoView({ block: 'center' }); }
    return;
  }
  // tidy up: drop completely empty sets and empty entries
  w.entries.forEach((e) => {
    if (!isLift(e)) return;
    e.sets = e.sets.filter((s) => !isBlank(s));
    e.sets.forEach(tidySet);
  });
  w.entries = w.entries.filter((e) => (isLift(e) ? e.sets.length || e.note : !blankCardio(e)));
  w.endedAt = nowIso();
  await saveWorkout(w);
  const dest = withBack('#/summary/' + w.id, '#/workouts');
  const moved = location.hash === dest ? null : new Promise((r) => { window.addEventListener('hashchange', r, { once: true }); setTimeout(r, 500); });
  go(dest);
  if (moved) await moved; // the route change closes pop-ups, so wait for it before any reveal
  await checkPlaque();
}

// ============================================================
// Picker: adding an exercise or a cardio activity to a workout
// ============================================================
// Exercises go: search → variant → subvariant → machine. Every level after the search looks the same:
// a box that filters the options and can add a new one, the options, a "none" choice, and ‹ Back to the
// level before it (not all the way to the search). When a level appears:
//  • Variant: Variants option on, and the exercise has at least one visible variant
//    (always for a just-created exercise or when changing an entry, so a variant can be added on the spot).
//  • Subvariant: Subvariants option on and a variant was picked (even with none yet, so one can be added on the spot; v0.12).
//  • Machine: Machines option on and the picked variant is a machine variant (even with none yet, to add the first).
// Where the sheet is lives in its data attributes (see PSTATE): exercise, variant and subvariant picked so far,
// trail (levels shown, for Back), q (search text), isnew (exercise just created), replace (entry being changed).
const PICK_LEVELS = {
  variant: { word: 'variant', none: 'No variant', ask: 'Which variant?', eg: 'Dumbbell' },
  subvariant: { word: 'subvariant', none: 'None', ask: 'Which subvariant?', eg: 'Close-Grip' },
  machine: { word: 'machine', none: 'Not specified', ask: 'Which machine?', eg: 'Hammer Strength' },
};
function pickerHtml(kind, replacing) {
  return `<h3>${kind === 'activity' ? 'Add cardio' : replacing ? 'Change exercise' : 'Add exercise'}</h3>
    <input id="pick-q" placeholder="${kind === 'activity' ? 'Search or type a new activity (e.g. Run)' : 'Search or type a new exercise'}" autocomplete="off" autocapitalize="words">
    <div class="pick-list" id="pick-list"></div>`;
}
function openPicker(kind, opts = {}) {
  const sheet = openSheet(pickerHtml(kind, opts.replace), onPickClick, onPickInput, null, { top: true });
  sheet.dataset.picker = kind;
  if (opts.replace) sheet.dataset.replace = opts.replace;
  drawPickList(sheet);
  if (opts.focus !== false) sheet.querySelector('#pick-q').focus();
  return sheet;
}
function onPickInput(e, sheet) {
  if (e.target.id === 'pick-q') { sheet.dataset.q = e.target.value; drawPickList(sheet); }
  if (e.target.id === 'lvl-q') drawLevelList(sheet);
}
const PSTATE = ['picker', 'ex', 'var', 'sub', 'trail', 'q', 'isnew', 'replace', 'step'];
const pickerState = (sheet) => Object.fromEntries(PSTATE.filter((k) => sheet.dataset[k] !== undefined).map((k) => [k, sheet.dataset[k]]));
// Name checks can show their own pop-up, which closes the picker. This brings it back with the same state.
function resumePicker(state) {
  const open = document.querySelector('.sheet[data-picker]');
  const sheet = open || openPicker(state.picker || 'exercise', { focus: false, replace: state.replace });
  Object.assign(sheet.dataset, state);
  if (!open && sheet.dataset.q) { sheet.querySelector('#pick-q').value = sheet.dataset.q; drawPickList(sheet); }
  return sheet;
}
function currentPicker(kind) {
  const open = document.querySelector('.sheet[data-picker]');
  return open || openPicker(kind, { focus: false });
}
const pickerPool = (kind) => (kind === 'activity' ? [...S.act.values()] : [...S.ex.values()]);

function drawPickList(sheet) {
  const kind = sheet.dataset.picker;
  const q = sheet.querySelector('#pick-q').value.trim();
  const ql = q.toLowerCase();
  const pool = pickerPool(kind);
  const all = pool.filter((x) => !x.hidden);
  const match = all.filter((x) => !ql || x.name.toLowerCase().includes(ql) || (q && nameKey(x.name).includes(nameKey(q))));
  const btn = (x) => `<button data-pick="${esc(x.id)}">${esc(x.name)}</button>`;
  let html = '';
  const exact = q ? pool.find((x) => nameKey(x.name) === nameKey(q)) : null;
  if (exact && exact.hidden) html += `<button data-pick="${esc(exact.id)}" class="hidden-pick">Unhide “${esc(exact.name)}” and add it</button>`;
  else if (q && !exact) html += `<button class="primary" data-create="1">+ Add “${esc(q)}” to library</button>`;
  if (!all.length) html += `<div class="faint small" style="padding:8px 2px">${kind === 'activity' ? 'No cardio activities yet. Type one above (Walk, Run, Bike…).' : 'Your library is empty. Type a name above to add your first exercise.'}</div>`;
  else html += match.sort(byName).map(btn).join('');
  sheet.querySelector('#pick-list').innerHTML = html;
}

// ---- levels below the exercise ----
const trailOf = (sheet) => (sheet.dataset.trail ? sheet.dataset.trail.split(',') : []);
function showLevel(sheet, level) {
  const t = trailOf(sheet);
  if (t[t.length - 1] !== level) t.push(level);
  sheet.dataset.trail = t.join(',');
  drawLevel(sheet, level);
}
function levelPool(sheet) {
  const ex = S.ex.get(sheet.dataset.ex), step = sheet.dataset.step;
  if (step === 'variant') return { ex, scope: ex, pool: ex.variants };
  const v = ex.variants.find((x) => x.id === sheet.dataset.var);
  const key = step === 'subvariant' ? 'subvariants' : 'machines';
  if (!v[key]) v[key] = [];
  return { ex, scope: v, pool: v[key] };
}
function drawLevel(sheet, level) {
  sheet.dataset.step = level;
  const L = PICK_LEVELS[level], ex = S.ex.get(sheet.dataset.ex);
  const v = level === 'variant' ? null : ex.variants.find((x) => x.id === sheet.dataset.var);
  const sv = level === 'machine' && sheet.dataset.sub ? (v.subvariants || []).find((c) => c.id === sheet.dataset.sub) : null;
  const title = [sv && sv.name, v && v.name, ex.name].filter(Boolean).join(' ');
  const hint = level === 'variant' && sheet.dataset.isnew ? 'Added to your library. Pick a variant, add one, or skip.' : L.ask;
  sheet.innerHTML = `<h3>${esc(title)}</h3>
    <p class="muted small" style="margin:-6px 0 12px">${hint}</p>
    <input id="lvl-q" placeholder="Search or add a ${L.word} (e.g. ${L.eg})" autocomplete="off" autocapitalize="words">
    <div class="lvl-list" id="lvl-list"></div>
    <div class="actions"><button data-back="1">‹ Back</button></div>`;
  drawLevelList(sheet);
}
function drawLevelList(sheet) {
  const L = PICK_LEVELS[sheet.dataset.step];
  const q = sheet.querySelector('#lvl-q').value.trim(), ql = q.toLowerCase();
  const { pool } = levelPool(sheet);
  const shown = pool.filter((x) => !x.hidden);
  const match = shown.filter((x) => !ql || x.name.toLowerCase().includes(ql) || nameKey(x.name).includes(nameKey(q)));
  const exact = q ? pool.find((x) => nameKey(x.name) === nameKey(q)) : null;
  let html = '';
  if (exact && exact.hidden) html += `<button data-lpick="${esc(exact.id)}" class="hidden-pick">Unhide “${esc(exact.name)}” and use it</button>`;
  else if (q && !exact) html += `<button class="primary" data-ladd="1">+ Add “${esc(q)}” as a new ${L.word}</button>`;
  if (!shown.length && !q) html += `<div class="faint small" style="padding:0 2px 8px">No ${L.word}s yet. Type one above to add it, or skip.</div>`;
  html += `<div class="variant-grid">${match.map((x) => `<button data-lpick="${esc(x.id)}">${esc(x.name)}</button>`).join('')}
    ${q ? '' : `<button data-lpick="" class="ghost-outline">${L.none}</button>`}</div>`;
  sheet.querySelector('#lvl-list').innerHTML = html;
}
// A choice at the current level (id null = the "none" choice) moves on to the next level that applies.
function chooseLevel(sheet, id) {
  const step = sheet.dataset.step, ex = S.ex.get(sheet.dataset.ex);
  if (step === 'variant') return afterVariant(sheet, ex, id);
  if (step === 'subvariant') return afterSubvariant(sheet, ex, sheet.dataset.var || null, id);
  return finishPick(ex, sheet.dataset.var || null, sheet.dataset.sub || null, id);
}
const activeKids = (v, key) => (v && v[key] ? v[key].filter((c) => !c.hidden) : []);
function afterVariant(sheet, ex, vId) {
  Object.assign(sheet.dataset, { var: vId || '', sub: '' });
  const v = vId ? ex.variants.find((x) => x.id === vId) : null;
  if (v && SETTINGS.subvariants) return showLevel(sheet, 'subvariant');
  return afterSubvariant(sheet, ex, vId, null);
}
function afterSubvariant(sheet, ex, vId, subId) {
  sheet.dataset.sub = subId || '';
  const v = vId ? ex.variants.find((x) => x.id === vId) : null;
  if (v && SETTINGS.machines && isMachineVariant(v)) return showLevel(sheet, 'machine');
  return finishPick(ex, vId, subId, null);
}
async function addAtLevel(sheet) {
  const step = sheet.dataset.step, input = sheet.querySelector('#lvl-q'), name = input.value.trim();
  if (!name) { input.focus(); return; }
  const { ex, scope, pool } = levelPool(sheet);
  const state = pickerState(sheet);
  const r = await vetName(step, name, { scope });
  const again = resumePicker(state);
  if (r.action === 'cancel') { drawLevel(again, step); again.querySelector('#lvl-q').value = name; drawLevelList(again); return; }
  let c = r.action === 'use' ? r.item : null;
  if (!c) {
    c = { id: db.uid(), name, hidden: false, createdAt: nowIso(), updatedAt: nowIso() };
    if (step === 'variant') Object.assign(c, { subvariants: [], machines: [] });
    pool.push(c);
  }
  c.hidden = false;
  await saveExercise(ex);
  return chooseLevel(again, c.id);
}

async function useItem(kind, item) {
  if (item.hidden) { item.hidden = false; if (kind === 'activity') await saveActivity(item); else await saveExercise(item); }
}
async function onPickClick(e, sheet) {
  const kind = sheet.dataset.picker || 'exercise';
  const pick = e.target.closest('[data-pick]');
  const create = e.target.closest('[data-create]');
  if (create) {
    const name = sheet.querySelector('#pick-q').value.trim();
    if (!name) return;
    const state = pickerState(sheet);
    const r = await vetName(kind, name);
    const again = resumePicker(state);
    if (r.action === 'cancel') return;
    if (r.action === 'use') { await useItem(kind, r.item); return pickItem(kind, r.item); }
    if (kind === 'activity') {
      const a = { id: db.uid(), name, hidden: false, createdAt: nowIso(), updatedAt: nowIso() };
      S.act.set(a.id, a); await saveActivity(a);
      return addCardioEntry(a);
    }
    const ex = { id: db.uid(), name, variants: [], hidden: false, createdAt: nowIso(), updatedAt: nowIso(), lastUsed: null };
    S.ex.set(ex.id, ex); await saveExercise(ex);
    return pickItem(kind, ex, { isNew: true, sheet: again });
  }
  if (pick) {
    const item = (kind === 'activity' ? S.act : S.ex).get(pick.dataset.pick);
    await useItem(kind, item);
    return pickItem(kind, item);
  }
  const lpick = e.target.closest('[data-lpick]');
  if (lpick) {
    const { ex, pool } = levelPool(sheet);
    const item = lpick.dataset.lpick ? pool.find((x) => x.id === lpick.dataset.lpick) : null;
    if (item && item.hidden) { item.hidden = false; await saveExercise(ex); }
    return chooseLevel(sheet, item ? item.id : null);
  }
  if (e.target.closest('[data-ladd]')) return addAtLevel(sheet);
  if (e.target.closest('[data-back]')) { // one level up; from the first level, back to the search with its text
    const t = trailOf(sheet); t.pop(); sheet.dataset.trail = t.join(',');
    const prev = t[t.length - 1];
    if (!prev) {
      sheet.dataset.isnew = ''; delete sheet.dataset.step;
      sheet.innerHTML = pickerHtml(kind, sheet.dataset.replace);
      sheet.querySelector('#pick-q').value = sheet.dataset.q || '';
      return drawPickList(sheet);
    }
    if (prev === 'variant') Object.assign(sheet.dataset, { var: '', sub: '' });
    if (prev === 'subvariant') sheet.dataset.sub = '';
    return drawLevel(sheet, prev);
  }
}
function pickItem(kind, item, { isNew = false, sheet = null } = {}) {
  if (kind === 'activity') return addCardioEntry(item);
  sheet = sheet || currentPicker('exercise');
  Object.assign(sheet.dataset, { ex: item.id, var: '', sub: '', trail: '', isnew: isNew ? '1' : '' });
  if (!SETTINGS.variant) return finishPick(item, null, null, null);
  if (activeVariants(item).length || isNew || sheet.dataset.replace) return showLevel(sheet, 'variant');
  return afterVariant(sheet, item, null);
}
// The end of the path: add a new entry, or (when changing one) update it in place, keeping its sets and note.
function finishPick(ex, variantId, subvariantId, machineId) {
  const sheet = document.querySelector('.sheet[data-picker]');
  const replaceId = sheet && sheet.dataset.replace;
  if (replaceId) return changeEntry(replaceId, ex, variantId, subvariantId, machineId);
  return addEntry(ex, variantId, subvariantId, machineId);
}
async function changeEntry(entryId, ex, variantId, subvariantId, machineId) {
  const w = curWorkout();
  const entry = w && w.entries.find((x) => x.id === entryId);
  closeSheet();
  if (!entry) return;
  // levels that are switched off keep what was logged (hidden, never deleted) when the level above didn't change
  const sameEx = entry.exerciseId === ex.id;
  if (sameEx && !SETTINGS.variant) [variantId, subvariantId, machineId] = [entry.variantId, entry.subvariantId, entry.machineId];
  const sameVar = sameEx && (entry.variantId || null) === (variantId || null);
  if (sameVar && !SETTINGS.subvariants) subvariantId = entry.subvariantId;
  if (sameVar && !SETTINGS.machines) machineId = entry.machineId;
  Object.assign(entry, { exerciseId: ex.id, variantId: variantId || null, subvariantId: subvariantId || null, machineId: machineId || null });
  if (isInclineEntry(entry) && (!entry.incline || entry.incline.value === null)) entry.incline = lastIncline(entry, w.id) || entry.incline || null;
  ex.lastUsed = nowIso();
  await Promise.all([saveWorkout(w), saveExercise(ex)]);
  renderWorkout(w.id);
}
function openChangePicker(entry) {
  const ex = S.ex.get(entry.exerciseId);
  const sheet = openPicker('exercise', { focus: false, replace: entry.id });
  if (ex && SETTINGS.variant) { Object.assign(sheet.dataset, { ex: ex.id, var: '', sub: '', trail: '' }); showLevel(sheet, 'variant'); }
}

async function addEntry(ex, variantId, subvariantId = null, machineId = null) {
  const w = curWorkout();
  const entry = { id: db.uid(), kind: 'lift', exerciseId: ex.id, variantId: variantId || null, subvariantId: subvariantId || null, machineId: machineId || null, note: '', sets: [newSet()], incline: null };
  if (isInclineEntry(entry)) entry.incline = lastIncline(entry, w.id); // pre-filled from last time
  w.entries.push(entry);
  ex.lastUsed = nowIso();
  await Promise.all([saveWorkout(w), saveExercise(ex)]);
  closeSheet();
  renderWorkout(w.id, `[data-entry="${entry.id}"] [data-field="weight"]`);
}
async function addCardioEntry(a) {
  const w = curWorkout();
  const entry = { id: db.uid(), kind: 'cardio', activityId: a.id, minutes: null, miles: null, calories: null, note: '' };
  w.entries.push(entry);
  await saveWorkout(w);
  closeSheet();
  renderWorkout(w.id, `[data-entry="${entry.id}"] [data-field="minutes"]`);
}

// ============================================================
// Library: exercises and cardio activities
// ============================================================
function usage(exId, varId) {
  let n = 0;
  for (const w of S.wo.values()) for (const e of liftEntries(w)) if (e.exerciseId === exId && (varId === undefined || (e.variantId || null) === varId)) n++;
  return n;
}
function kidUsage(exId, varId, kind, kidId) {
  const f = kind === 'subvariant' ? 'subvariantId' : 'machineId';
  let n = 0;
  for (const w of S.wo.values()) for (const e of liftEntries(w)) if (e.exerciseId === exId && e.variantId === varId && e[f] === kidId) n++;
  return n;
}
function actUsage(actId) {
  let n = 0;
  for (const w of S.wo.values()) for (const e of w.entries) if (!isLift(e) && e.activityId === actId) n++;
  return n;
}

function renderLibrary() { keepPending(() => renderLibraryNow()); }
function renderLibraryNow() {
  const tab = META.libTab === 'activities' ? 'activities' : 'exercises';
  const isAct = tab === 'activities';
  const all = (isAct ? [...S.act.values()] : [...S.ex.values()]).sort(byName);
  const active = all.filter((x) => !x.hidden);
  const hidden = all.filter((x) => x.hidden);
  const item = (x) => {
    if (isAct) return `<button class="list-item" data-nav="#/activity/${esc(x.id)}"><div class="grow"><div class="title">${esc(x.name)}</div><div class="sub">${plural(actUsage(x.id), 'entry').replace('entrys', 'entries')}</div></div><span class="chev">›</span></button>`;
    const vs = activeVariants(x);
    return `<button class="list-item" data-nav="#/exercise/${esc(x.id)}"><div class="grow"><div class="title">${esc(x.name)}</div>
      ${SETTINGS.variant ? `<div class="sub">${vs.length ? esc(vs.map((v) => v.name).join(' · ')) : 'No variants'}</div>` : ''}</div><span class="chev">›</span></button>`;
  };
  app.innerHTML = topbar('Library', '#/', 'Home') + `<main>
    <div class="seg" role="group" aria-label="Library section">
      <button data-act="lib-tab" data-tab="exercises" class="${!isAct ? 'on' : ''}">Exercises</button>
      <button data-act="lib-tab" data-tab="activities" class="${isAct ? 'on' : ''}">Cardio activities</button>
    </div>
    <div class="row" style="margin-bottom:12px"><input id="new-ex" data-pending class="grow" placeholder="${isAct ? 'New activity (e.g. Run)' : 'New exercise name'}" autocomplete="off" autocapitalize="words"><button class="primary" data-act="lib-add">Add</button></div>
    ${active.length ? active.map(item).join('') : `<div class="empty">${isAct ? 'No cardio activities yet. Add one above, or while logging cardio.' : 'Your library is empty. Add your first exercise above, or add exercises on the fly while logging a workout.'}</div>`}
    ${hidden.length ? `<div class="section-label">Hidden</div>${hidden.map(item).join('')}` : ''}
  </main>`;
}

async function libraryAdd() {
  const isAct = META.libTab === 'activities';
  const input = document.getElementById('new-ex');
  const name = input.value.trim();
  if (!name) { input.focus(); return; }
  const kind = isAct ? 'activity' : 'exercise';
  const r = await vetName(kind, name);
  if (r.action === 'cancel') return;
  if (r.action === 'use') { await useItem(kind, r.item); go(`#/${kind}/${r.item.id}`); return; }
  if (isAct) {
    const a = { id: db.uid(), name, hidden: false, createdAt: nowIso(), updatedAt: nowIso() };
    S.act.set(a.id, a); await saveActivity(a); go('#/activity/' + a.id); return;
  }
  const ex = { id: db.uid(), name, variants: [], hidden: false, createdAt: nowIso(), updatedAt: nowIso(), lastUsed: null };
  S.ex.set(ex.id, ex); await saveExercise(ex);
  go('#/exercise/' + ex.id);
}

const fmtWhen = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
function undoCard(kind, id) {
  const m = lastMergeInto(kind, id);
  if (!m) return '';
  return `<div class="card undo-card"><div class="small">Merged <b>${esc(m.sourceName)}</b> into <b>${esc(m.targetName)}</b> on ${esc(fmtWhen(m.at))}.</div>
    <button class="block" data-act="undo-merge" data-merge="${esc(m.id)}" style="margin-top:8px">Undo merge</button></div>`;
}

let curExId = null;
function renderExerciseEdit(id) { keepPending(() => renderExerciseEditNow(id)); }
function renderExerciseEditNow(id) {
  curExId = id;
  const ex = S.ex.get(id);
  const uses = usage(ex.id);
  const kidSection = (v, kind, label) => {
    const key = kind === 'subvariant' ? 'subvariants' : 'machines';
    const kids = v[key] || [];
    return `<div class="kids" data-var="${esc(v.id)}"><span class="kids-label">${label}</span>
      ${kids.map((c) => `<button class="kid-chip${c.hidden ? ' hid' : ''}" data-act="kid-menu" data-kind="${kind}" data-kid="${esc(c.id)}">${esc(c.name)}${c.hidden ? ' (hidden)' : ''}</button>`).join('')}
      <button class="kid-add" data-act="kid-add" data-kind="${kind}">+ Add</button></div>`;
  };
  const vrow = (v) => `<div class="var-row" data-var="${esc(v.id)}"><input data-vfield="name" value="${esc(v.name)}" autocomplete="off" autocapitalize="words">
    <button data-act="var-menu" aria-label="Variant options">⋯</button></div>
    ${SETTINGS.subvariants ? kidSection(v, 'subvariant', 'Subvariants') : ''}${SETTINGS.machines && isMachineVariant(v) ? kidSection(v, 'machine', 'Machines') : ''}`;
  const live = ex.variants.filter((v) => !v.hidden);
  const hid = ex.variants.filter((v) => v.hidden);
  const noVarUses = usage(ex.id, null);
  const noVarRow = noVarUses && ex.variants.length ? `<div class="var-row novar"><span class="novar-label">No variant <small class="faint">· ${plural(noVarUses, 'workout')}</small></span>
    <button data-act="novar-menu" aria-label="No-variant options">⋯</button></div>` : '';
  const variantsCard = !SETTINGS.variant ? '' : `<div class="card"><div class="card-title">Variants</div>
      ${live.map(vrow).join('') || '<div class="faint small" style="margin-bottom:8px">No variants yet.</div>'}${noVarRow}
      <div class="row"><input id="new-var" data-pending class="grow" placeholder="Add variant (e.g. Barbell)" autocomplete="off" autocapitalize="words"><button data-act="var-add">Add</button></div>
      ${hid.length ? `<div class="section-label">Hidden variants</div>${hid.map(vrow).join('')}` : ''}
    </div>`;
  const others = [...S.ex.values()].filter((x) => x.id !== ex.id).length;
  app.innerHTML = topbar(ex.name, '#/library', 'Library') + `<main>
    <div class="card"><label class="muted small">Exercise name</label><input data-exfield="name" value="${esc(ex.name)}" autocomplete="off" autocapitalize="words" style="margin-top:4px">
      <div class="faint small" style="margin-top:6px">Logged in ${plural(uses, 'workout')}</div></div>
    ${undoCard('exercise', ex.id)}
    ${variantsCard}
    ${others || ex.variants.length ? '<button class="block" data-act="merge-start" style="margin-bottom:8px">Merge this exercise into…</button>' : ''}
    ${ex.hidden ? '<button class="block" data-act="ex-unhide">Unhide exercise</button>'
      : `<button class="ghost danger block" data-act="ex-remove">${uses ? 'Hide exercise' : 'Delete exercise'}</button>
         ${uses ? '<p class="faint small" style="text-align:center">Hiding removes it from the picker but keeps all its history.</p>' : ''}`}
  </main>`;
}

async function onExerciseAction(act, el) {
  const ex = S.ex.get(curExId);
  const vEl = el.closest('[data-var]');
  const v = vEl ? ex.variants.find((x) => x.id === vEl.dataset.var) : null;
  if (act === 'var-add') {
    const input = document.getElementById('new-var');
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    const r = await vetName('variant', name, { scope: ex });
    if (r.action === 'cancel') return;
    if (r.action === 'use') r.item.hidden = false;
    else ex.variants.push({ id: db.uid(), name, hidden: false, createdAt: nowIso(), updatedAt: nowIso(), subvariants: [], machines: [] });
    input.value = '';
    await saveExercise(ex); renderExerciseEdit(ex.id);
    document.getElementById('new-var').focus();
  } else if (act === 'var-menu') {
    const used = usage(ex.id, v.id);
    const choice = await choiceSheet(v.name, used ? `Used in ${plural(used, 'workout')}.` : 'Not used in any workout yet.', [
      v.hidden ? { label: 'Unhide variant', value: 'unhide', kind: 'primary' } : used ? { label: 'Hide variant', value: 'hide' } : { label: 'Delete variant', value: 'delete', kind: 'danger' },
      ...(used ? [{ label: 'Merge into…', value: 'merge' }] : []),
      { label: 'Cancel', value: null }]);
    if (choice === 'hide') v.hidden = true;
    else if (choice === 'unhide') v.hidden = false;
    else if (choice === 'delete') ex.variants = ex.variants.filter((x) => x !== v);
    else if (choice === 'merge') return openMerge({ level: 'variant', ex, variant: v });
    else return;
    await saveExercise(ex); renderExerciseEdit(ex.id);
  } else if (act === 'kid-add' || act === 'kid-menu') {
    const kind = el.dataset.kind, key = kind === 'subvariant' ? 'subvariants' : 'machines';
    v[key] = v[key] || [];
    if (act === 'kid-add') {
      const name = await inputSheet(kind === 'subvariant' ? `New subvariant of ${v.name}` : `New ${v.name.toLowerCase()} for ${ex.name}`, '', kind === 'subvariant' ? 'e.g. Close-Grip' : 'e.g. Hammer Strength Iso-Lateral');
      if (!name) return;
      const r = await vetName(kind, name, { scope: v });
      if (r.action === 'cancel') return;
      if (r.action === 'use') r.item.hidden = false;
      else v[key].push({ id: db.uid(), name, hidden: false, createdAt: nowIso(), updatedAt: nowIso() });
    } else {
      const c = v[key].find((x) => x.id === el.dataset.kid);
      const used = kidUsage(ex.id, v.id, kind, c.id);
      const choice = await choiceSheet(c.name, used ? `Used in ${plural(used, 'workout')}.` : 'Not used in any workout yet.', [
        { label: 'Rename', value: 'rename' },
        c.hidden ? { label: 'Unhide', value: 'unhide', kind: 'primary' } : used ? { label: 'Hide', value: 'hide' } : { label: 'Delete', value: 'delete', kind: 'danger' },
        { label: 'Cancel', value: null }]);
      if (choice === 'rename') {
        const name = await inputSheet(`Rename ${kind}`, c.name);
        if (!name || name === c.name) return;
        const r = nameKey(name) === nameKey(c.name) ? { action: 'create' } : await vetName(kind, name, { scope: v, selfId: c.id, mode: 'rename' });
        if (r.action !== 'create') return;
        c.name = name; touch(c);
      } else if (choice === 'hide') c.hidden = true;
      else if (choice === 'unhide') c.hidden = false;
      else if (choice === 'delete') v[key] = v[key].filter((x) => x !== c);
      else return;
    }
    await saveExercise(ex); renderExerciseEdit(ex.id);
  } else if (act === 'novar-menu') {
    const n = usage(ex.id, null);
    const c = await choiceSheet('No variant', `Sets of ${esc(ex.name)} logged without a variant (${plural(n, 'workout')}). Move them into a variant if they belong there.`,
      [{ label: 'Merge into…', value: 'merge', kind: 'primary' }, { label: 'Cancel', value: null }]);
    if (c) return openMerge({ level: 'novariant', ex });
  } else if (act === 'merge-start') {
    return openMerge({ level: 'exercise', ex });
  } else if (act === 'undo-merge') {
    return askUndo(el.dataset.merge);
  } else if (act === 'ex-remove') {
    if (usage(ex.id)) { ex.hidden = true; await saveExercise(ex); go('#/library'); }
    else if (await confirmSheet(`Delete “${ex.name}”?`)) { S.ex.delete(ex.id); await db.remove('exercises', ex.id); go('#/library'); }
  } else if (act === 'ex-unhide') {
    ex.hidden = false; await saveExercise(ex); renderExerciseEdit(ex.id);
  }
}

// Renames are checked for duplicates when the field is left (not on every keystroke).
function onExerciseInput(el) {
  if (el.dataset.exfield === 'name') document.querySelector('.topbar h1').textContent = el.value.trim() || ' ';
}
async function onExerciseChange(el) {
  const ex = S.ex.get(curExId);
  if (!ex) return;
  if (el.dataset.exfield === 'name') {
    const name = el.value.trim();
    if (!name || name === ex.name) { el.value = ex.name; document.querySelector('.topbar h1').textContent = ex.name; return; }
    const caseOnly = nameKey(name) === nameKey(ex.name);
    const r = caseOnly ? { action: 'create' } : await vetName('exercise', name, { selfId: ex.id, mode: 'rename' });
    if (r.action !== 'create') { el.value = ex.name; const h = document.querySelector('.topbar h1'); if (h) h.textContent = ex.name; return; }
    ex.name = name; await saveExercise(ex);
  } else if (el.dataset.vfield === 'name') {
    const v = ex.variants.find((x) => x.id === el.closest('[data-var]').dataset.var);
    const name = el.value.trim();
    if (!name || name === v.name) { el.value = v.name; return; }
    const caseOnly = nameKey(name) === nameKey(v.name);
    const r = caseOnly ? { action: 'create' } : await vetName('variant', name, { scope: ex, selfId: v.id, mode: 'rename' });
    if (r.action !== 'create') { el.value = v.name; return; }
    v.name = name; touch(v); await saveExercise(ex);
  }
}

let curActId = null;
function renderActivityEdit(id) {
  curActId = id;
  const a = S.act.get(id);
  const uses = actUsage(a.id);
  const others = [...S.act.values()].filter((x) => x.id !== a.id).length;
  app.innerHTML = topbar(a.name, '#/library', 'Library') + `<main>
    <div class="card"><label class="muted small">Cardio activity name</label><input data-actfield="name" value="${esc(a.name)}" autocomplete="off" autocapitalize="words" style="margin-top:4px">
      <div class="faint small" style="margin-top:6px">Logged ${plural(uses, 'time')}</div></div>
    ${undoCard('activity', a.id)}
    ${others ? '<button class="block" data-act="merge-start" style="margin-bottom:8px">Merge into another activity…</button>' : ''}
    ${a.hidden ? '<button class="block" data-act="act-unhide">Unhide activity</button>'
      : `<button class="ghost danger block" data-act="act-remove">${uses ? 'Hide activity' : 'Delete activity'}</button>`}
  </main>`;
}
async function onActivityAction(act, el) {
  const a = S.act.get(curActId);
  if (act === 'merge-start') return openMerge({ level: 'activity', act: a });
  if (act === 'undo-merge') return askUndo(el.dataset.merge);
  if (act === 'act-remove') {
    if (actUsage(a.id)) { a.hidden = true; await saveActivity(a); go('#/library'); }
    else if (await confirmSheet(`Delete “${a.name}”?`)) { S.act.delete(a.id); await db.remove('activities', a.id); go('#/library'); }
  } else if (act === 'act-unhide') { a.hidden = false; await saveActivity(a); renderActivityEdit(a.id); }
}
async function onActivityChange(el) {
  const a = S.act.get(curActId);
  if (!a || el.dataset.actfield !== 'name') return;
  const name = el.value.trim();
  if (!name || name === a.name) { el.value = a.name; return; }
  const r = nameKey(name) === nameKey(a.name) ? { action: 'create' } : await vetName('activity', name, { selfId: a.id, mode: 'rename' });
  if (r.action !== 'create') { el.value = a.name; const h = document.querySelector('.topbar h1'); if (h) h.textContent = a.name; return; }
  a.name = name; await saveActivity(a);
}

// ============================================================
// Merge (and undo)
// What can be merged ("source"): a whole exercise, one variant, the sets an exercise has with
// no variant, or a cardio activity. Exercise history can land in any exercise's "no variant"
// history or in one of its variants; a whole exercise can also keep its own variants.
// ============================================================
const KEEP = '__keep__', NOVAR = '__none__';
const srcLabel = (src) => (src.level === 'activity' ? src.act.name : src.level === 'exercise' ? src.ex.name
  : src.level === 'variant' ? `${src.ex.name} · ${src.variant.name}` : `${src.ex.name} (no variant)`);
function slotLabel(ex, slot) {
  if (slot === KEEP) return ex.name;
  const v = slot && slot !== NOVAR ? ex.variants.find((x) => x.id === slot) : null;
  return v ? `${ex.name} · ${v.name}` : `${ex.name} (no variant)`;
}
function srcMatches(src, e) {
  if (src.level === 'activity') return !isLift(e) && e.activityId === src.act.id;
  if (!isLift(e) || e.exerciseId !== src.ex.id) return false;
  if (src.level === 'exercise') return true;
  if (src.level === 'variant') return e.variantId === src.variant.id;
  return !e.variantId;
}
function mergeImpact(src) {
  const workouts = new Set(); let sets = 0, entries = 0;
  for (const w of S.wo.values()) for (const e of w.entries) if (srcMatches(src, e)) { workouts.add(w.id); entries++; if (isLift(e)) sets += e.sets.length; }
  return { workouts: workouts.size, sets, entries };
}

function openMerge(src) {
  const isAct = src.level === 'activity';
  const self = isAct ? src.act : src.ex;
  const candidates = () => (isAct ? [...S.act.values()].filter((x) => x.id !== self.id)
    : [...S.ex.values()].filter((x) => src.level !== 'exercise' || x.id !== self.id));
  const list = (q) => candidates().filter((x) => !q || x.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.id === self.id ? -1 : b.id === self.id ? 1 : byName(a, b)))
    .map((x) => `<button data-target="${esc(x.id)}">${esc(x.name)}${x.id === self.id ? ' <span class="faint">(this exercise)</span>' : ''}${x.hidden ? ' <span class="faint">(hidden)</span>' : ''}</button>`).join('') || '<p class="faint small">No matches.</p>';
  openSheet(`<h3>Merge “${esc(srcLabel(src))}” into…</h3>
    <p class="muted small" style="margin:-6px 0 10px">Pick the ${isAct ? 'activity' : 'exercise'} to keep. Its history moves there.</p>
    <input id="merge-q" placeholder="Search" autocomplete="off"><div class="pick-list" id="merge-list">${list('')}</div>`,
  (e) => {
    const b = e.target.closest('[data-target]'); if (!b) return;
    const tgt = (isAct ? S.act : S.ex).get(b.dataset.target);
    if (isAct) return openMergeConfirm(src, tgt, null);
    openSlotStep(src, tgt);
  }, (e, sh) => { if (e.target.id === 'merge-q') sh.querySelector('#merge-list').innerHTML = list(e.target.value.trim()); }, null, { top: true });
}
function openSlotStep(src, tgt) {
  const slots = [];
  const srcVars = src.level === 'exercise' ? src.ex.variants.filter((v) => usage(src.ex.id, v.id)) : [];
  if (src.level === 'exercise' && srcVars.length) slots.push({ id: KEEP, label: `Keep its variants`, hint: `${srcVars.map((v) => v.name).join(', ')} — same names are combined` });
  slots.push({ id: NOVAR, label: `${tgt.name} — no variant` });
  for (const v of tgt.variants) slots.push({ id: v.id, label: `${tgt.name} · ${v.name}${v.hidden ? ' (hidden)' : ''}` });
  const own = (sl) => tgt.id === src.ex.id && ((src.level === 'variant' && sl.id === src.variant.id) || (src.level === 'novariant' && sl.id === NOVAR));
  const options = slots.filter((sl) => !own(sl));
  if (!SETTINGS.variant) return openMergeConfirm(src, tgt, src.level === 'exercise' ? KEEP : NOVAR);
  if (options.length === 1) return openMergeConfirm(src, tgt, options[0].id);
  openSheet(`<h3>Where should “${esc(srcLabel(src))}” go?</h3>
    <p class="muted small" style="margin:-6px 0 10px">Pick a variant of ${esc(tgt.name)} if the sets belong there, so their history stays together.</p>
    <div class="pick-list">${options.map((sl) => `<button data-slot="${esc(sl.id)}">${esc(sl.label)}${sl.hint ? `<span class="slot-hint">${esc(sl.hint)}</span>` : ''}</button>`).join('')}</div>
    <div class="actions"><button data-a="cancel">Cancel</button></div>`,
  (e) => {
    if (e.target.closest('[data-a="cancel"]')) { closeSheet(); return; }
    const b = e.target.closest('[data-slot]'); if (b) openMergeConfirm(src, tgt, b.dataset.slot);
  });
}
function openMergeConfirm(src, tgt, slot) {
  const isAct = src.level === 'activity';
  const imp = mergeImpact(src);
  const from = srcLabel(src), to = isAct ? tgt.name : slotLabel(tgt, slot);
  const what = isAct ? `${plural(imp.entries, 'cardio entry').replace('entrys', 'entries')} in ${plural(imp.workouts, 'workout')}` : `${plural(imp.workouts, 'workout')} and ${plural(imp.sets, 'set')}`;
  const removed = isAct || src.level === 'exercise' ? `<li>“${esc(isAct ? src.act.name : src.ex.name)}” is removed from your library.</li>`
    : src.level === 'variant' ? `<li>The “${esc(src.variant.name)}” variant is removed from ${esc(src.ex.name)}.</li>` : '';
  const keepLine = slot === KEEP ? `<li>Its variants come along; any with the same name as one of ${esc(tgt.name)}'s are combined.</li>` : '';
  let n = 5;
  const sheet = openSheet(`<h3 class="danger-title">⚠️ Merge “${esc(from)}” into “${esc(to)}”?</h3>
    <ul class="warn-list">
      <li><b>${esc(what)}</b> move from “${esc(from)}” to “${esc(to)}”.</li>
      ${isAct ? '' : '<li>Their charts, PRs and last-3 history will combine.</li>'}
      ${keepLine}${removed}
      <li>Double-check these really are the same. You can undo the most recent merge from “${esc(tgt.name)}”, but don't count on it as a safety net.</li>
    </ul>
    <button class="block" data-a="backup">Export a backup first</button>
    <div class="actions"><button data-a="cancel">Cancel</button><button class="danger-fill" data-a="go" disabled>Merge (${n})</button></div>`,
  async (e) => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'cancel') { closeSheet(); return; }
    if (a.dataset.a === 'backup') { await exportBackup(); a.textContent = 'Backup exported ✓'; return; }
    if (a.dataset.a === 'go' && !a.disabled) {
      closeSheet();
      await doMerge(src, tgt, slot);
      go(isAct ? '#/activity/' + tgt.id : '#/exercise/' + tgt.id);
    }
  });
  const btn = sheet.querySelector('[data-a="go"]');
  const t = setInterval(() => {
    if (!btn.isConnected) { clearInterval(t); return; }
    n--;
    if (n <= 0) { clearInterval(t); btn.disabled = false; btn.textContent = 'Merge'; } else btn.textContent = `Merge (${n})`;
  }, 1000);
}

async function doMerge(src, tgt, slot) {
  const m = { id: db.uid(), v: 2, at: nowIso(), level: src.level, moved: [], variantMap: {}, addedVariantIds: [], undoneAt: null, sourceName: srcLabel(src) };
  const ops = [], changedW = new Set();
  if (src.level === 'activity') {
    Object.assign(m, { sourceId: src.act.id, targetId: tgt.id, targetName: tgt.name, sourceSnapshot: clone(src.act), targetWasHidden: !!tgt.hidden });
    for (const w of S.wo.values()) for (const e of w.entries) if (srcMatches(src, e)) {
      m.moved.push({ workoutId: w.id, entryId: e.id, fromActivityId: src.act.id, toActivityId: tgt.id });
      e.activityId = tgt.id; changedW.add(w);
    }
    tgt.hidden = false; touch(tgt);
    S.act.delete(src.act.id);
    ops.push({ store: 'activities', put: tgt }, { store: 'activities', del: src.act.id });
  } else {
    const keep = slot === KEEP;
    const tVarId = keep || slot === NOVAR || !slot ? null : slot;
    const tv = tVarId ? tgt.variants.find((v) => v.id === tVarId) : null;
    Object.assign(m, {
      sourceExerciseId: src.ex.id, sourceVariantId: src.level === 'variant' ? src.variant.id : null,
      sourceId: src.level === 'variant' ? src.variant.id : src.ex.id, targetId: tgt.id, targetVariantId: tVarId, keepVariants: keep,
      targetName: slotLabel(tgt, slot), targetWasHidden: !!tgt.hidden, targetVariantWasHidden: tv ? !!tv.hidden : null,
      sourceSnapshot: src.level === 'exercise' ? clone(src.ex) : src.level === 'variant' ? clone(src.variant) : null,
      sourceVariantIndex: src.level === 'variant' ? src.ex.variants.indexOf(src.variant) : null
    });
    if (keep) {
      for (const sv of src.ex.variants) {
        const match = tgt.variants.find((x) => nameKey(x.name) === nameKey(sv.name));
        if (match) m.variantMap[sv.id] = match.id;
        else { tgt.variants.push(clone(sv)); m.variantMap[sv.id] = sv.id; m.addedVariantIds.push(sv.id); }
      }
    }
    // subvariants and machines travel with their sets: same name in the destination variant → combined, otherwise copied over
    m.addedKids = [];
    const srcVarOf = (vid) => (src.level === 'variant' ? src.variant : vid ? src.ex.variants.find((x) => x.id === vid) : null) || null;
    const carry = (srcV, tgtV, kind, id) => {
      if (!id || !srcV || !tgtV) return null;
      const key = kind === 'subvariant' ? 'subvariants' : 'machines';
      tgtV[key] = tgtV[key] || [];
      if (srcV === tgtV) return id;
      const c = (srcV[key] || []).find((x) => x.id === id);
      if (!c) return null;
      const match = tgtV[key].find((x) => nameKey(x.name) === nameKey(c.name));
      if (match) return match.id;
      tgtV[key].push(clone(c)); m.addedKids.push({ variantId: tgtV.id, kind, id: c.id });
      return c.id;
    };
    for (const w of S.wo.values()) for (const e of liftEntries(w)) if (srcMatches(src, e)) {
      const toVar = keep ? (e.variantId ? m.variantMap[e.variantId] || null : null) : tVarId;
      const tgtV = toVar ? tgt.variants.find((x) => x.id === toVar) : null, sV = srcVarOf(e.variantId);
      const toSub = carry(sV, tgtV, 'subvariant', e.subvariantId), toMach = carry(sV, tgtV, 'machine', e.machineId);
      m.moved.push({ workoutId: w.id, entryId: e.id, fromExerciseId: e.exerciseId, fromVariantId: e.variantId || null, toExerciseId: tgt.id, toVariantId: toVar,
        fromSubvariantId: e.subvariantId || null, fromMachineId: e.machineId || null, toSubvariantId: toSub, toMachineId: toMach });
      e.exerciseId = tgt.id; e.variantId = toVar; e.subvariantId = toSub; e.machineId = toMach; changedW.add(w);
    }
    tgt.hidden = false; if (tv) tv.hidden = false;
    if (src.level === 'exercise') {
      tgt.lastUsed = [tgt.lastUsed, src.ex.lastUsed].filter(Boolean).sort().pop() || null;
      S.ex.delete(src.ex.id);
      ops.push({ store: 'exercises', del: src.ex.id });
      if (META.progressKey && META.progressKey.startsWith(src.ex.id + '|')) META.progressKey = null;
    } else if (src.level === 'variant') {
      src.ex.variants = src.ex.variants.filter((v) => v.id !== src.variant.id);
      if (src.ex !== tgt) ops.push({ store: 'exercises', put: touch(src.ex) });
    }
    ops.push({ store: 'exercises', put: touch(tgt) });
  }
  for (const w of changedW) ops.push({ store: 'workouts', put: touch(w) });
  ops.push({ store: 'merges', put: m });
  S.merges.set(m.id, m);
  await db.batch(ops);
  return m;
}

// The most recent merge into this exercise/activity that hasn't been undone (only that one can be undone).
function lastMergeInto(kind, id) {
  const list = [...S.merges.values()].filter((m) => m.v === 2 && !m.undoneAt && m.targetId === id && (kind === 'activity') === (m.level === 'activity'))
    .sort((a, b) => b.at.localeCompare(a.at));
  const m = list[0];
  if (!m) return null;
  if (m.level === 'activity') return !S.act.has(m.sourceId) && S.act.has(id) ? m : null;
  if (!S.ex.has(id)) return null;
  if (m.level === 'exercise') return S.ex.has(m.sourceExerciseId) ? null : m;
  const srcEx = S.ex.get(m.sourceExerciseId);
  if (!srcEx) return null;
  if (m.level === 'variant') return srcEx.variants.some((v) => v.id === m.sourceVariantId) ? null : m;
  return m; // no-variant history
}
async function askUndo(mergeId) {
  const m = S.merges.get(mergeId);
  if (!m) return;
  const ok = await confirmSheet(`Undo merging “${m.sourceName}” into “${m.targetName}”?`, 'Undo merge');
  if (!ok) return;
  await undoMerge(m);
  go(m.level === 'activity' ? '#/activity/' + m.sourceId : '#/exercise/' + m.sourceExerciseId);
}
async function undoMerge(m) {
  const ops = [], changedW = new Set();
  const findEntry = (mv) => { const w = S.wo.get(mv.workoutId); const e = w && w.entries.find((x) => x.id === mv.entryId); return e ? { w, e } : null; };
  if (m.level === 'activity') {
    const src = clone(m.sourceSnapshot), tgt = S.act.get(m.targetId);
    for (const mv of m.moved) { const f = findEntry(mv); if (f && !isLift(f.e) && f.e.activityId === m.targetId) { f.e.activityId = mv.fromActivityId; changedW.add(f.w); } }
    tgt.hidden = !!m.targetWasHidden; touch(tgt);
    S.act.set(src.id, src);
    ops.push({ store: 'activities', put: tgt }, { store: 'activities', put: touch(src) });
  } else {
    const tgt = S.ex.get(m.targetId);
    const movedIds = new Set(m.moved.map((x) => x.entryId));
    let srcEx;
    if (m.level === 'exercise') { srcEx = clone(m.sourceSnapshot); S.ex.set(srcEx.id, srcEx); }
    else srcEx = S.ex.get(m.sourceExerciseId);
    if (m.level === 'variant') { // back in its original place in the list
      const at = m.sourceVariantIndex >= 0 ? Math.min(m.sourceVariantIndex, srcEx.variants.length) : srcEx.variants.length;
      srcEx.variants.splice(at, 0, clone(m.sourceSnapshot));
    }
    // variants that came over with "keep its variants" go back; if the target has since used one, it keeps its own copy
    for (const vid of m.addedVariantIds || []) {
      const v = tgt.variants.find((x) => x.id === vid);
      if (!v) continue;
      const users = [];
      for (const w of S.wo.values()) for (const e of liftEntries(w)) if (e.exerciseId === tgt.id && e.variantId === vid && !movedIds.has(e.id)) users.push([w, e]);
      tgt.variants = tgt.variants.filter((x) => x.id !== vid);
      if (users.length) { const copy = { ...clone(v), id: db.uid() }; tgt.variants.push(copy); users.forEach(([w, e]) => { e.variantId = copy.id; changedW.add(w); }); }
    }
    // subvariants/machines that were copied into a destination variant go back (kept as a copy if used since)
    for (const k of m.addedKids || []) {
      const tv = tgt.variants.find((x) => x.id === k.variantId);
      if (!tv) continue;
      const key = k.kind === 'subvariant' ? 'subvariants' : 'machines', f = k.kind === 'subvariant' ? 'subvariantId' : 'machineId';
      const c = (tv[key] || []).find((x) => x.id === k.id);
      if (!c) continue;
      const users = [];
      for (const w of S.wo.values()) for (const e of liftEntries(w)) if (e.exerciseId === tgt.id && e.variantId === tv.id && e[f] === k.id && !movedIds.has(e.id)) users.push([w, e]);
      tv[key] = tv[key].filter((x) => x.id !== k.id);
      if (users.length) { const copy = { ...clone(c), id: db.uid() }; tv[key].push(copy); users.forEach(([w, e]) => { e[f] = copy.id; changedW.add(w); }); }
    }
    for (const mv of m.moved) {
      const f = findEntry(mv);
      if (f && isLift(f.e) && f.e.exerciseId === mv.toExerciseId && (f.e.variantId || null) === (mv.toVariantId || null)) {
        f.e.exerciseId = mv.fromExerciseId; f.e.variantId = mv.fromVariantId;
        f.e.subvariantId = mv.fromSubvariantId || null; f.e.machineId = mv.fromMachineId || null; changedW.add(f.w);
      }
    }
    tgt.hidden = !!m.targetWasHidden;
    const tv = m.targetVariantId ? tgt.variants.find((v) => v.id === m.targetVariantId) : null;
    if (tv && m.targetVariantWasHidden !== null) tv.hidden = !!m.targetVariantWasHidden;
    ops.push({ store: 'exercises', put: touch(tgt) });
    if (srcEx !== tgt) ops.push({ store: 'exercises', put: touch(srcEx) });
  }
  for (const w of changedW) ops.push({ store: 'workouts', put: touch(w) });
  m.undoneAt = nowIso();
  ops.push({ store: 'merges', put: m });
  await db.batch(ops);
}

// ============================================================
// Progress: lifts (by exercise → variant → subvariant → machine) and body weight
// ============================================================
const e1rm = (s) => s.weight * (1 + s.reps / 30);
const usable = (s) => !isWarmup(s) && s.weight !== null && s.reps !== null;
const LEVELS = ['exercise', 'variant', 'subvariant', 'machine'];

// Every exercise combination that has at least one working set.
function liftCombos() {
  const seen = new Map();
  for (const w of S.wo.values()) for (const e of liftEntries(w)) {
    if (!e.sets.some(usable)) continue;
    const key = entryKey(e);
    if (!seen.has(key)) seen.set(key, { key, ids: key.split('|'), workouts: new Set() });
    seen.get(key).workouts.add(w.id);
  }
  return [...seen.values()];
}
// Name of one level's value ('' = nothing chosen at that level).
function levelName(level, ids, i) {
  const ex = S.ex.get(ids[0]);
  if (level === 'exercise') return ex ? ex.name + (ex.hidden ? ' (hidden)' : '') : '(deleted exercise)';
  const v = ex && ids[1] ? ex.variants.find((x) => x.id === ids[1]) : null;
  if (level === 'variant') return v ? v.name + (v.hidden ? ' (hidden)' : '') : 'No variant';
  const kid = v && ids[i] ? (v[level === 'subvariant' ? 'subvariants' : 'machines'] || []).find((x) => x.id === ids[i]) : null;
  if (level === 'subvariant') return kid ? kid.name : 'No subvariant';
  return kid ? kid.name : 'Machine not specified';
}
function keyName(key) {
  const ids = normKey(key).split('|');
  return fullName(entryParts({ exerciseId: ids[0], variantId: ids[1] || null, subvariantId: ids[2] || null, machineId: ids[3] || null }));
}
// Distinct values at the next level under a path, with how many workouts each covers.
function childrenAt(combos, path) {
  const m = new Map();
  for (const c of combos) {
    if (path.some((p, i) => c.ids[i] !== p)) continue;
    const val = c.ids[path.length];
    if (!m.has(val)) m.set(val, new Set());
    c.workouts.forEach((w) => m.get(val).add(w));
  }
  return [...m.entries()].map(([val, ws]) => ({ val, count: ws.size }));
}
// Skip levels where there's nothing to choose (only one option).
function settle(combos, path) {
  path = path.slice();
  while (path.length < 4) { const kids = childrenAt(combos, path); if (kids.length !== 1) break; path.push(kids[0].val); }
  return path;
}

function progressPoints(key, mode) {
  key = normKey(key);
  const pts = [];
  const workouts = [...S.wo.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const w of workouts) {
    const sets = liftEntries(w).filter((e) => entryKey(e) === key).flatMap((e) => e.sets).filter(usable);
    if (!sets.length) continue;
    const heaviest = sets.reduce((best, s) => (!best || s.weight > best.weight || (s.weight === best.weight && s.reps > best.reps) ? s : best), null);
    let pick = heaviest;
    if (mode === 'e1rm' && heaviest.weight > 0) {
      pick = sets.filter((s) => s.weight > 0).reduce((best, s) => (!best || e1rm(s) > e1rm(best) ? s : best), null);
    }
    pts.push({ id: w.id, date: w.date, weight: pick.weight, reps: pick.reps });
  }
  return pts;
}
function repPRs(key) {
  key = normKey(key);
  const best = new Map();
  const workouts = [...S.wo.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const w of workouts) {
    for (const e of liftEntries(w)) {
      if (entryKey(e) !== key) continue;
      for (const s of e.sets.filter(usable)) {
        if (s.reps < 1) continue;
        const cur = best.get(s.reps);
        if (!cur || s.weight > cur.weight) best.set(s.reps, { reps: s.reps, weight: s.weight, date: w.date, id: w.id });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.reps - b.reps);
}

// ============================================================
// Totals shared by the workout summary and the Lifetime tab.
// "Every rep" counting, like the golden plaque: warmups, drops, myo-rep mini-sets and forced reps all count.
// ============================================================
const MAX_SESSION_MIN = 300; // longer than 5 hours from start to Finish = probably logged later; left out of time totals
function workoutMinutes(w) {
  if (!w.endedAt || w.noTime) return null; // no start time: no duration
  const m = (new Date(w.endedAt) - new Date(w.date)) / 60000;
  return m >= 1 && m <= MAX_SESSION_MIN ? Math.round(m) : null;
}
function setReps(s) { return (s.reps || 0) + (s.drops || []).reduce((a, d) => a + (d.reps || 0), 0) + ((s.myo && s.myo.minis) || []).reduce((a, m) => a + (m.reps || 0), 0) + (s.force ? s.force.reps || 0 : 0); }
function setVolume(s) {
  const v = (w, r) => (w > 0 && r > 0 ? w * r : 0);
  return v(s.weight, s.reps) + (s.drops || []).reduce((a, d) => a + v(d.weight, d.reps), 0)
    + ((s.myo && s.myo.minis) || []).reduce((a, m) => a + v(s.weight, m.reps), 0) + (s.force ? v(s.weight, s.force.reps) : 0);
}
function workoutTotals(w) {
  const t = { exercises: 0, sets: 0, reps: 0, volume: 0, cardio: 0, minutes: 0, miles: 0, calories: 0 };
  for (const e of w.entries) {
    if (isLift(e)) {
      const sets = e.sets.filter((s) => !isBlank(s));
      if (sets.length) t.exercises++;
      t.sets += sets.length;
      sets.forEach((s) => { t.reps += setReps(s); t.volume += setVolume(s); });
    } else { t.cardio++; t.minutes += e.minutes || 0; t.miles += e.miles || 0; t.calories += e.calories || 0; }
  }
  return t;
}
const fmtInt = (n) => Math.round(n).toLocaleString();
const fmtMiles = (n) => (Math.round(n * 10) / 10).toLocaleString();
function fmtDuration(min) {
  if (min === null || min === undefined) return '–';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}
const stat = (label, value, nav) => nav
  ? `<button class="stat" data-nav="${esc(nav)}"><span class="stat-v">${value}</span><span class="stat-l">${esc(label)}</span></button>`
  : `<div class="stat"><span class="stat-v">${value}</span><span class="stat-l">${esc(label)}</span></div>`;

// Rep PRs set in this workout: a working set heavier than every earlier workout's best at the same rep count
// for the same exercise/variant (same rules as the Rep PR table). A rep count with no earlier history isn't a PR.
function workoutPRs(w) {
  const out = [];
  const keys = [...new Set(liftEntries(w).map(entryKey))];
  for (const key of keys) {
    const earlier = new Map();
    for (const o of S.wo.values()) {
      if (o.id === w.id || !(o.date < w.date || (o.date === w.date && o.createdAt < w.createdAt))) continue;
      for (const e of liftEntries(o)) if (entryKey(e) === key) for (const s of e.sets.filter(usable)) if (s.reps >= 1) earlier.set(s.reps, Math.max(earlier.get(s.reps) ?? -Infinity, s.weight));
    }
    const best = new Map();
    for (const e of liftEntries(w)) if (entryKey(e) === key) for (const s of e.sets.filter(usable)) if (s.reps >= 1 && s.weight > (best.get(s.reps) ?? -Infinity)) best.set(s.reps, s.weight);
    for (const [reps, weight] of [...best.entries()].sort((a, b) => a[0] - b[0])) {
      const prev = earlier.get(reps);
      if (prev !== undefined && weight > prev) out.push({ key, reps, weight, prev });
    }
  }
  return out;
}

// ============================================================
// Workout summary: shown after Finish, and from a finished workout's "View summary".
// A plain table per exercise: set, weight, reps, set type (and RPE/ROM/notes when those fields are on).
// ============================================================
const TYPE_SHORT = { 'Warmup': 'Warmup', 'Drop Set': 'Drop', 'Superset': 'Superset', 'Myo-rep Match': 'Myo', 'Force Reps': 'Forced' };
function sessionMinutes(w) { // the real start-to-Finish time for this workout's summary
  if (!w.endedAt || w.noTime) return null; // no start time: no duration
  const m = Math.round((new Date(w.endedAt) - new Date(w.date)) / 60000);
  return m >= 1 ? m : null;
}
function renderSummary(id) {
  const w = S.wo.get(id);
  const [bh, bl] = backTo('#/workouts', 'Workouts');
  const mins = sessionMinutes(w);
  const title = w.name || (w.type === 'cardio' ? 'Cardio' : 'Workout');
  const lifts = liftEntries(w).filter((e) => e.sets.some((s) => !isBlank(s)));
  const cardio = w.entries.filter((e) => !isLift(e));
  // mark the first set that set each rep PR
  const prSets = new Set();
  for (const r of workoutPRs(w)) {
    const hit = lifts.filter((e) => entryKey(e) === r.key).flatMap((e) => e.sets).find((x) => usable(x) && x.reps === r.reps && x.weight === r.weight);
    if (hit) prSets.add(hit.id);
  }
  const prCount = prSets.size;
  const nSets = lifts.reduce((a, e) => a + e.sets.filter((x) => !isBlank(x)).length, 0);
  const num = (v) => (v === null || v === undefined ? '–' : esc(fmtNum(v)));
  const liftTable = (e) => {
    const sets = e.sets.filter((x) => !isBlank(x));
    const showType = (SETTINGS.setTypes && sets.some((x) => x.types.length)) || sets.some((x) => prSets.has(x.id));
    const showRpe = SETTINGS.rpe && sets.some((x) => x.rpe);
    const showRom = SETTINGS.rom && sets.some((x) => x.rom);
    let n = 0;
    const rows = sets.map((x) => {
      const warm = isWarmup(x);
      let reps = num(x.reps);
      if (SETTINGS.setTypes && x.types.includes('Myo-rep Match')) { const m = x.myo.minis.map((k) => k.reps).filter((k) => k !== null); if (m.length) reps += ' <span class="sub-x">+' + m.join('+') + '</span>'; }
      if (SETTINGS.setTypes && x.types.includes('Force Reps') && x.force && x.force.reps) reps += ` <span class="sub-x">+${x.force.reps}F</span>`;
      const types = SETTINGS.setTypes ? x.types.map((t) => TYPE_SHORT[t] || t).join(', ') : '';
      const pr = prSets.has(x.id) ? '<span class="pr-pill">PR</span>' : '';
      const main = `<tr class="${warm ? 'warm' : ''}"><td class="c-set">${warm ? 'W' : ++n}</td><td class="c-num">${num(x.weight)}</td><td class="c-num">${reps}</td>
        ${showType ? `<td class="c-type">${esc(types)}${types && pr ? ' ' : ''}${pr}</td>` : ''}${showRpe ? `<td class="c-num">${num(x.rpe)}</td>` : ''}${showRom ? `<td class="c-num">${num(x.rom)}</td>` : ''}</tr>`;
      const drops = SETTINGS.setTypes && x.types.includes('Drop Set')
        ? x.drops.filter((d) => d.weight !== null || d.reps !== null).map((d) => `<tr class="drop"><td class="c-set">↳</td><td class="c-num">${num(d.weight)}</td><td class="c-num">${num(d.reps)}</td>
          ${showType ? '<td class="c-type">Drop</td>' : ''}${showRpe ? '<td></td>' : ''}${showRom ? '<td></td>' : ''}</tr>`).join('') : '';
      return main + drops;
    }).join('');
    return `<section class="sum-ex"><div class="sum-name">${esc(entryName(e))}${inclineShown(e) ? ` <span class="sum-inc">${esc(inclineShown(e))}</span>` : ''}</div>
      <table class="sum-table"><thead><tr><th class="c-set">Set</th><th class="c-num">lb</th><th class="c-num">Reps</th>${showType ? '<th class="c-type">Type</th>' : ''}${showRpe ? '<th class="c-num">RPE</th>' : ''}${showRom ? '<th class="c-num">ROM</th>' : ''}</tr></thead>
      <tbody>${rows}</tbody></table>
      ${SETTINGS.notes && e.note ? `<div class="sum-note">${esc(e.note)}</div>` : ''}</section>`;
  };
  const cardioTable = cardio.length ? `<section class="sum-ex"><div class="sum-name">Cardio</div>
      <table class="sum-table"><thead><tr><th>Activity</th><th class="c-num">Min</th><th class="c-num">Mi</th><th class="c-num">Cal</th></tr></thead>
      <tbody>${cardio.map((e) => `<tr><td>${esc(entryName(e))}</td><td class="c-num">${num(e.minutes)}</td><td class="c-num">${num(e.miles)}</td><td class="c-num">${num(e.calories)}</td></tr>`).join('')}</tbody></table>
      ${SETTINGS.notes ? cardio.filter((e) => e.note).map((e) => `<div class="sum-note"><b>${esc(entryName(e))}:</b> ${esc(e.note)}</div>`).join('') : ''}</section>` : '';
  const facts = [lifts.length ? plural(lifts.length, 'exercise') : '', nSets ? plural(nSets, 'set') : '', cardio.length ? `${cardio.length} cardio` : '', prCount ? plural(prCount, 'PR') : ''].filter(Boolean).join(' · ');
  app.innerHTML = topbar('Summary', bh, bl) + `<main>
    <section class="card sum-card">
      <div class="sum-head"><h2>${esc(title)}</h2>
        <div class="sum-sub">${esc(longDate(w.date))}</div>
        ${w.noTime ? '' : `<div class="sum-time"><span>${esc(timeOf(w.date))}${w.endedAt ? ' – ' + esc(timeOf(w.endedAt)) : ''}</span><b>${mins !== null ? esc(fmtDuration(mins)) : ''}</b></div>`}
        ${facts ? `<div class="sum-sub">${facts}</div>` : ''}</div>
      ${lifts.map(liftTable).join('')}${cardioTable}
      ${!lifts.length && !cardio.length ? '<div class="empty">Nothing was logged in this workout.</div>' : ''}
    </section>
    <button class="primary block" data-nav="${esc(bh)}" style="padding:14px;margin-top:12px">Done</button>
  </main>`;
}

// ============================================================
// Progress → Lifetime: all-time totals from finished workouts (Settings → Lifetime totals)
// ============================================================
function lifetimeTotals() {
  const done = [...S.wo.values()].filter((w) => w.endedAt).sort((a, b) => a.date.localeCompare(b.date));
  const t = { workouts: done.length, days: new Set(done.map((w) => dayKey(new Date(w.date)))).size, minutes: 0, timed: 0, sets: 0, reps: 0, volume: 0, cardioMin: 0, miles: 0, calories: 0, first: done.length ? done[0].date : null, top: null, heaviest: null };
  const setsBy = new Map();
  for (const w of done) {
    const m = workoutMinutes(w); if (m !== null) { t.minutes += m; t.timed++; }
    const wt = workoutTotals(w);
    t.sets += wt.sets; t.reps += wt.reps; t.volume += wt.volume; t.cardioMin += wt.minutes; t.miles += wt.miles; t.calories += wt.calories;
    for (const e of liftEntries(w)) {
      const sets = e.sets.filter((s) => !isBlank(s));
      if (sets.length) setsBy.set(e.exerciseId, (setsBy.get(e.exerciseId) || 0) + sets.length);
      for (const s of sets) if (!isWarmup(s) && s.weight > 0 && s.reps > 0 && (!t.heaviest || s.weight > t.heaviest.weight)) t.heaviest = { weight: s.weight, reps: s.reps, e, w };
    }
  }
  const top = [...setsBy.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) t.top = { name: (S.ex.get(top[0]) || {}).name || '(deleted exercise)', sets: top[1] };
  return t;
}
function renderLifetime(head) {
  const t = lifetimeTotals();
  if (!t.workouts) { app.innerHTML = head + `<div class="empty">Finish a workout and your lifetime totals start adding up here.</div></main>`; return; }
  const stats = [
    stat('Workouts', fmtInt(t.workouts), '#/workouts'), stat('Days trained', fmtInt(t.days)),
    stat('Time training', t.timed ? fmtDuration(t.minutes) : '–'), stat('Sets', fmtInt(t.sets)),
    stat('Reps', fmtInt(t.reps)), stat('Weight lifted', `${fmtInt(t.volume)} lb`), stat('Cardio', t.cardioMin ? fmtDuration(t.cardioMin) : '–'),
    stat('Cardio distance', `${fmtMiles(t.miles)} mi`), stat('Calories (cardio)', fmtInt(t.calories))
  ];
  if (SETTINGS.weighHome) stats.push(stat('Weigh-ins', fmtInt(S.wi.size)));
  app.innerHTML = head + `
    <section class="card sum-card">
      <div class="sum-sub">Since your first workout on ${esc(new Date(t.first).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }))}</div>
      <div class="stats">${stats.join('')}</div>
      ${t.top || t.heaviest ? '<div class="sum-section">Records</div>' : ''}
      ${t.top ? `<div class="sum-row"><div class="grow"><div class="sum-name">Most-trained exercise</div><div class="sum-sub">${esc(t.top.name)}</div></div><div class="sum-num">${plural(t.top.sets, 'set')}</div></div>` : ''}
      ${t.heaviest ? `<button class="sum-row as-btn" data-nav="${esc(withBack('#/workout/' + t.heaviest.w.id, '#/progress'))}"><div class="grow"><div class="sum-name">Heaviest set</div><div class="sum-sub">${esc(entryName(t.heaviest.e))} · ${esc(shortDate(t.heaviest.w.date))}</div></div><div class="sum-num">${esc(fmtNum(t.heaviest.weight))} × ${t.heaviest.reps}</div></button>` : ''}
    </section>
    <p class="faint small" style="margin:10px 4px 0">Finished workouts only. Reps and weight count every rep: warmups, drops, myo-rep mini-sets and forced reps. Time counts start to Finish; sessions over 5 hours are left out.</p>
  </main>`;
}

// Progress tabs: Lifts always; Body weight and Lifetime only when switched on in Settings.
function progTabs() {
  return [['lifts', 'Lifts'], SETTINGS.weighHome && ['weight', 'Body weight'], SETTINGS.lifetime && ['lifetime', 'Lifetime']].filter(Boolean);
}
function renderProgress() {
  const tabs = progTabs();
  const tab = tabs.some(([id]) => id === META.progTab) ? META.progTab : 'lifts';
  const head = topbar('Progress', '#/', 'Home') + `<main>
    ${tabs.length > 1 ? `<div class="seg" role="group" aria-label="Progress section" style="grid-template-columns:repeat(${tabs.length},1fr)">
      ${tabs.map(([id, label]) => `<button data-act="prog-tab" data-tab="${id}" class="${tab === id ? 'on' : ''}">${label}</button>`).join('')}</div>` : ''}`;
  if (tab === 'weight') return renderWeightProgress(head);
  if (tab === 'lifetime') return renderLifetime(head);
  const combos = liftCombos();
  if (!combos.length) { app.innerHTML = head + `<div class="empty">Log some working sets and your progress charts will show up here.</div></main>`; return; }
  let key = META.progressKey ? normKey(META.progressKey) : null;
  if (!key || !combos.some((c) => c.key === key)) {
    // default: the most recently trained combination
    const recent = sortedWorkouts().flatMap((w) => liftEntries(w)).find((e) => e.sets.some(usable) && combos.some((c) => c.key === entryKey(e)));
    key = recent ? entryKey(recent) : combos[0].key;
    META.progressKey = key;
  }
  const ids = key.split('|');
  const crumbs = [];
  for (let i = 0; i < 4; i++) {
    const kids = childrenAt(combos, ids.slice(0, i));
    if (i === 0 || kids.length > 1) crumbs.push(`<button class="crumb" data-act="browse" data-depth="${i}">${esc(levelName(LEVELS[i], ids, i))}</button>`);
  }
  const mode = META.chartMode === 'e1rm' ? 'e1rm' : 'heaviest';
  const prs = repPRs(key);
  app.innerHTML = head + `
    <button class="pick-card" data-act="browse" data-depth="0"><span class="grow"><span class="pick-title">${esc(keyName(key))}</span>
      <span class="pick-sub">Change exercise</span></span><span class="chev">›</span></button>
    ${crumbs.length > 1 ? `<div class="crumbs">${crumbs.join('<span class="crumb-sep">›</span>')}</div>` : ''}
    <div class="seg-label">Chart workout progress by: <button class="info-btn" data-act="e1rm-info" aria-label="How ${mode === 'e1rm' ? 'Best est. max' : 'Heaviest set'} works">ⓘ</button></div>
    <div class="seg" role="group" aria-label="Chart workout progress by">
      <button data-act="mode" data-mode="heaviest" class="${mode === 'heaviest' ? 'on' : ''}">Heaviest set</button>
      <button data-act="mode" data-mode="e1rm" class="${mode === 'e1rm' ? 'on' : ''}">Best est. max</button>
    </div>
    <div class="card chart-card">
      <div class="chart-legend"><span><i class="lg-line"></i>Weight (lb)</span><span><i class="lg-bar"></i>Reps</span><span class="faint">Tap a point to open it</span></div>
      <div class="chart" id="chart"></div>
    </div>
    <div class="section-label">Rep PRs</div>
    <div class="card" style="padding:4px 12px">
      <table class="pr-table"><thead><tr><th>Reps</th><th>Best weight</th><th>Date</th></tr></thead>
      <tbody>${prs.map((r) => `<tr data-nav="${esc(withBack('#/workout/' + r.id, '#/progress'))}"><td>${r.reps}</td><td>${fmtNum(r.weight)} lb</td><td>${esc(fmtWhen(r.date))} <span class="chev">›</span></td></tr>`).join('')}</tbody></table>
    </div>
    <p class="faint small" style="text-align:center">Working sets only · base reps only (drops, myo-rep mini-sets and forced reps don't count)</p>
  </main>`;
  drawChart(progressPoints(key, mode));
}

// Exercise browser: search exercises, then tap down through only the levels that have choices.
function openLiftBrowser(startPath = []) {
  const combos = liftCombos();
  let path = startPath.slice();
  const sheet = openSheet('', (e) => {
    const crumb = e.target.closest('[data-up]');
    if (crumb) { path = path.slice(0, +crumb.dataset.up); return draw(); }
    const b = e.target.closest('[data-val]');
    if (!b) return;
    path = settle(combos, [...path, b.dataset.val]);
    if (path.length === 4) { META.progressKey = path.join('|'); closeSheet(); saveMeta(); renderProgress(); return; }
    draw();
  }, (e) => { if (e.target.id === 'lb-q') drawList(); }, null, { top: true });
  function drawList() {
    const q = (sheet.querySelector('#lb-q') || {}).value || '';
    const kids = childrenAt(combos, path);
    const level = LEVELS[path.length];
    let rows = kids.map((k) => ({ ...k, name: levelName(level, [...path, k.val], path.length) }));
    if (level === 'exercise' && q.trim()) rows = rows.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()) || nameKey(r.name).includes(nameKey(q)));
    rows.sort((a, b) => (a.val === '' ? 1 : b.val === '' ? -1 : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
    sheet.querySelector('#lb-list').innerHTML = rows.map((r) => {
      const more = settle(combos, [...path, r.val]).length < 4;
      return `<button data-val="${esc(r.val)}" class="lb-row"><span class="grow">${esc(r.name)}<small>${plural(r.count, 'workout')}</small></span>${more ? '<span class="chev">›</span>' : ''}</button>`;
    }).join('') || '<p class="faint small">No matches.</p>';
  }
  function draw() {
    const ids = [...path, '', '', ''];
    const crumbs = path.map((v, i) => `<button class="crumb" data-up="${i}">${esc(levelName(LEVELS[i], ids, i))}</button>`);
    const level = LEVELS[path.length];
    sheet.innerHTML = `<h3>${path.length ? 'Pick a ' + level : 'Pick an exercise'}</h3>
      ${path.length ? `<div class="crumbs"><button class="crumb" data-up="0">All exercises</button><span class="crumb-sep">›</span>${crumbs.join('<span class="crumb-sep">›</span>')}</div>`
        : '<input id="lb-q" placeholder="Search exercises" autocomplete="off">'}
      <div class="pick-list" id="lb-list"></div>`;
    drawList();
    const q = sheet.querySelector('#lb-q'); if (q) q.focus();
  }
  draw();
}

// The ⓘ explains whichever chart mode is selected.
function showE1rmInfo() {
  const body = META.chartMode === 'e1rm' ? `<h3>Best est. max</h3>
    <p class="sheet-body">Estimates the most you could lift for one rep, using the Epley formula:</p>
    <p class="formula">est. max = weight × (1 + reps ÷ 30)</p>
    <p class="sheet-body muted">Example: 185 lb × 8 reps → 185 × (1 + 8 ÷ 30) ≈ 234 lb.<br>It's only used to choose which set represents each workout; the chart still shows that set's real weight and reps. Bodyweight and assisted sets (0 lb or less) use the heaviest set instead.</p>`
    : `<h3>Heaviest set</h3>
    <p class="sheet-body">Each workout is shown by its heaviest working set: the highest weight you lifted that day.</p>
    <p class="formula">heaviest = highest weight · ties → more reps</p>
    <p class="sheet-body muted">Example: 185 × 8 and 195 × 5 → the chart shows 195 lb × 5.<br>Warmups don't count, and only base reps are used (drops, myo-rep mini-sets and forced reps are left out).</p>`;
  openSheet(body + '<div class="actions"><button class="primary" data-a="ok">Got it</button></div>', (e) => { if (e.target.closest('[data-a]')) closeSheet(); });
}

function niceStep(range, targetTicks) {
  const raw = range / Math.max(1, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function drawChart(pts) {
  const box = document.getElementById('chart');
  const H = 260, top = 8, bottom = 30, AX_L = 46, AX_R = 30, SP = 58;
  const plotH = H - top - bottom;
  const avail = box.clientWidth - AX_L - AX_R;
  const W = Math.max(avail, pts.length * SP);
  const xs = pts.map((_, i) => (pts.length === 1 ? W / 2 : SP / 2 + i * ((W - SP) / (pts.length - 1))));
  // weight sits in the upper part of the chart, reps bars in the lower third
  const ws = pts.map((p) => p.weight);
  let lo = Math.min(...ws), hi = Math.max(...ws);
  if (hi - lo < 1e-9) { const pad = Math.max(5, Math.abs(hi) * 0.1); lo -= pad; hi += pad; }
  const bandTop = 0.12, bandBot = 0.58;
  const span = (hi - lo) / (bandBot - bandTop);
  const dHi = hi + span * bandTop, dLo = dHi - span;
  const yW = (v) => top + (dHi - v) / (dHi - dLo) * plotH;
  const maxReps = Math.max(...pts.map((p) => p.reps), 1);
  const rTop = maxReps / 0.33;
  const yR = (v) => top + plotH - (v / rTop) * plotH;
  const step = niceStep(dHi - dLo, 4);
  const ticks = [];
  for (let t = Math.ceil(dLo / step) * step; t <= dHi + 1e-9; t += step) ticks.push(Math.round(t * 100) / 100);
  const rStep = niceStep(rTop, 3);
  const rTicks = [];
  for (let t = 0; t <= rTop + 1e-9; t += rStep) rTicks.push(Math.round(t * 10) / 10);
  const grid = ticks.map((t) => `<line class="c-grid" x1="0" x2="${W}" y1="${yW(t)}" y2="${yW(t)}"/>`).join('');
  const bw = Math.min(26, SP * 0.45);
  const bars = pts.map((p, i) => { const y = yR(p.reps); return `<path class="c-bar" d="M${xs[i] - bw / 2},${top + plotH} V${y + 4} q0,-4 4,-4 H${xs[i] + bw / 2 - 4} q4,0 4,4 V${top + plotH} Z"/>
    <text class="c-rep" x="${xs[i]}" y="${top + plotH - 6}">${p.reps}</text>`; }).join('');
  const line = pts.length > 1 ? `<polyline class="c-line" points="${pts.map((p, i) => `${xs[i]},${yW(p.weight)}`).join(' ')}"/>` : '';
  const dots = pts.map((p, i) => `<g class="c-hit" data-nav="${esc(withBack('#/workout/' + p.id, '#/progress'))}"><rect x="${xs[i] - SP / 2}" y="0" width="${SP}" height="${H}" fill="transparent"/>
    <circle class="c-dot" cx="${xs[i]}" cy="${yW(p.weight)}" r="4.5"/><text class="c-wlabel" x="${xs[i]}" y="${yW(p.weight) - 10}">${fmtNum(p.weight)}</text></g>`).join('');
  const dates = pts.map((p, i) => `<text class="c-date" x="${xs[i]}" y="${H - 10}">${esc(shortDate(p.date))}</text>`).join('');
  const left = `<svg width="${AX_L}" height="${H}" class="c-axis">${ticks.map((t) => `<text x="${AX_L - 6}" y="${yW(t) + 4}" text-anchor="end">${fmtNum(t)}</text>`).join('')}<text x="4" y="${top + 2}" class="c-unit" text-anchor="start" dominant-baseline="hanging">lb</text></svg>`;
  const right = `<svg width="${AX_R}" height="${H}" class="c-axis">${rTicks.map((t) => `<text x="6" y="${yR(t) + 4}">${fmtNum(t)}</text>`).join('')}</svg>`;
  box.innerHTML = `${left}<div class="c-scroll" id="c-scroll"><svg width="${W}" height="${H}" role="img" aria-label="Weight and reps per workout">
    <line class="c-base" x1="0" x2="${W}" y1="${top + plotH}" y2="${top + plotH}"/>${grid}${bars}${line}${dates}${dots}</svg></div>${right}`;
  const sc = document.getElementById('c-scroll');
  sc.scrollLeft = sc.scrollWidth; // newest on screen
  if (W > avail + 1) box.insertAdjacentHTML('afterend', `<div class="faint small" style="text-align:center;padding:2px 0 6px">‹ swipe the chart for older workouts · ${pts.length} total</div>`);
}


async function onProgressAction(act, el) {
  if (act === 'prog-tab') { META.progTab = el.dataset.tab; renderProgress(); return saveMeta(); }
  if (act === 'mode') { META.chartMode = el.dataset.mode; renderProgress(); return saveMeta(); }
  if (act === 'e1rm-info') return showE1rmInfo();
  if (act === 'browse') {
    const ids = normKey(META.progressKey).split('|');
    return openLiftBrowser(ids.slice(0, +el.dataset.depth));
  }
  if (act === 'w-range') { META.wRange = el.dataset.range; renderProgress(); return saveMeta(); }
  if (act === 'w-line') {
    const k = el.dataset.line; const next = { ...META.wLines, [k]: !META.wLines[k] };
    if (!next.actual && !next.trend) return; // keep at least one line
    META.wLines = next; renderProgress(); return saveMeta();
  }
  if (act === 'w-add') return openWeighSheet(null);
  if (act === 'w-edit') return openWeighSheet(S.wi.get(el.dataset.weigh));
  if (act === 'trend-info') return showTrendInfo();
}

// ============================================================
// Body weight (weigh-ins)
// ============================================================
const W_RANGES = [['1w', '1W', 7], ['1m', '1M', 30], ['3m', '3M', 91], ['6m', '6M', 182], ['1y', '1Y', 365], ['all', 'All', null]];
const RANGE_WORDS = { '1w': 'the last week', '1m': 'the last month', '3m': 'the last 3 months', '6m': 'the last 6 months', '1y': 'the last year', all: 'all time' };
const weighByDate = (date) => [...S.wi.values()].find((x) => x.date === date) || null;
const todayKey = () => dayKey(new Date());
const fmtDay = (key, opts = { month: 'short', day: 'numeric' }) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString([], opts); };
function fmtRate(r) {
  if (r === null) return '—';
  const v = Math.round(r * 10) / 10;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} lb/week`;
}

function renderWeightProgress(head) {
  const all = trendSeries([...S.wi.values()]);
  if (!all.length) {
    app.innerHTML = head + `<div class="empty">No weigh-ins yet. Log one here or from the home screen, and your trend will build from there.</div>
      <button class="primary block" data-act="w-add">+ Add weigh-in</button></main>`;
    return;
  }
  const range = W_RANGES.find((r) => r[0] === META.wRange) || W_RANGES[2];
  const today = dayNum(todayKey());
  const startDay = range[2] ? today - range[2] + 1 : all[0].day;
  const shown = all.filter((p) => p.day >= startDay);
  const rate = weeklyRate(shown);
  const L = META.wLines;
  app.innerHTML = head + `
    <div class="seg seg6" role="group" aria-label="Time frame">${W_RANGES.map(([id, label]) => `<button data-act="w-range" data-range="${id}" class="${range[0] === id ? 'on' : ''}">${label}</button>`).join('')}</div>
    <div class="card rate-card"><div class="grow"><div class="rate-label">Rate of change <button class="info-btn" data-act="trend-info" aria-label="How trend and rate work">ⓘ</button></div>
      <div class="rate-value">${esc(fmtRate(rate))}</div>
      <div class="faint small">${rate === null ? 'Needs at least 2 weigh-ins a few days apart in this time frame' : `Trend weight over ${RANGE_WORDS[range[0]]}`}</div></div>
      ${shown.length ? `<div class="rate-now"><div class="faint small">Trend now</div><b>${fmtNum(Math.round(all[all.length - 1].trend * 10) / 10)}</b><span class="faint small"> lb</span></div>` : ''}</div>
    <div class="card chart-card">
      <div class="line-toggles">
        <button class="line-toggle${L.actual ? ' on' : ''}" data-act="w-line" data-line="actual"><i class="lg-actual"></i>Actual weight</button>
        <button class="line-toggle${L.trend ? ' on' : ''}" data-act="w-line" data-line="trend"><i class="lg-trend"></i>Trend weight</button>
      </div>
      <div id="wchart" class="wchart"></div>
    </div>
    <div class="row" style="justify-content:space-between;margin:18px 4px 8px"><span class="section-label" style="margin:0">Weigh-ins</span>
      <button class="small-btn" data-act="w-add">+ Add</button></div>
    ${shown.length ? shown.slice().reverse().map((p) => `<button class="list-item" data-act="w-edit" data-weigh="${esc(p.id)}"><div class="grow"><div class="title">${fmtNum(p.weight)} lb</div>
      <div class="sub">${esc(fmtDay(p.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))} · trend ${fmtNum(Math.round(p.trend * 10) / 10)}</div></div><span class="chev">›</span></button>`).join('')
      : '<div class="empty">No weigh-ins in this time frame.</div>'}
  </main>`;
  drawWeightChart(shown, startDay, today);
}

function drawWeightChart(pts, startDay, endDay) {
  const box = document.getElementById('wchart');
  if (!box) return;
  const L = META.wLines;
  if (!pts.length) { box.innerHTML = '<div class="empty small">No weigh-ins in this time frame.</div>'; return; }
  const W = Math.max(260, box.clientWidth), H = 220, padL = 40, padR = 10, top = 14, bottom = 24;
  const vals = [...(L.actual ? pts.map((p) => p.weight) : []), ...(L.trend ? pts.map((p) => p.trend) : [])];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 2) { const mid = (hi + lo) / 2; lo = mid - 1; hi = mid + 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const span = Math.max(1, endDay - startDay);
  const x = (d) => padL + ((d - startDay) / span) * (W - padL - padR);
  const y = (v) => top + ((hi - v) / (hi - lo)) * (H - top - bottom);
  const step = niceStep(hi - lo, 4);
  const ticks = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(Math.round(t * 10) / 10);
  const grid = ticks.map((t) => `<line class="c-grid" x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}"/><text class="w-axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${fmtNum(t)}</text>`).join('');
  const dayKeyOf = (d) => { const dt = new Date(d * 86400000); return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`; };
  const xl = [startDay, Math.round((startDay + endDay) / 2), endDay].map((d, i) => `<text class="w-axis" x="${x(d)}" y="${H - 6}" text-anchor="${['start', 'middle', 'end'][i]}">${esc(fmtDay(dayKeyOf(d)))}</text>`).join('');
  const poly = (key) => (pts.length > 1 ? `<polyline class="${key === 'trend' ? 'w-trend' : 'w-actual'}" points="${pts.map((p) => `${x(p.day)},${y(p[key])}`).join(' ')}"/>` : '');
  const dots = L.actual ? pts.map((p) => `<g class="c-hit" data-act="w-edit" data-weigh="${esc(p.id)}"><circle cx="${x(p.day)}" cy="${y(p.weight)}" r="12" fill="transparent"/><circle class="w-dot" cx="${x(p.day)}" cy="${y(p.weight)}" r="${pts.length > 60 ? 2 : 3.5}"/></g>`).join('') : '';
  const tdots = !L.actual && L.trend ? pts.map((p) => `<g class="c-hit" data-act="w-edit" data-weigh="${esc(p.id)}"><circle cx="${x(p.day)}" cy="${y(p.trend)}" r="12" fill="transparent"/></g>`).join('') : '';
  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Body weight over time">${grid}${xl}${L.actual ? poly('weight') : ''}${L.trend ? poly('trend') : ''}${dots}${tdots}</svg>`;
}

function showTrendInfo() {
  openSheet(`<h3>Trend weight and rate</h3>
    <p class="sheet-body">Body weight swings a few pounds day to day with water, salt and food. The <b>trend weight</b> smooths that out: each day it moves ${Math.round(TREND_ALPHA * 100)}% of the way toward that day's weigh-in (an exponentially weighted moving average, as used in “The Hacker's Diet”). Missed days are handled automatically.</p>
    <p class="formula">trend = yesterday's trend + ${TREND_ALPHA} × (today's weight − yesterday's trend)</p>
    <p class="sheet-body muted">The <b>rate</b> is the slope of the trend line across the time frame you've picked, shown per week. It needs at least two weigh-ins a few days apart.</p>
    <div class="actions"><button class="primary" data-a="ok">Got it</button></div>`, (e) => { if (e.target.closest('[data-a]')) closeSheet(); });
}

// Add or edit a weigh-in. One per day: saving onto a day that already has one asks to replace it.
function openWeighSheet(existing, presetDate) {
  const date = existing ? existing.date : presetDate || todayKey();
  const sheet = openSheet(`<h3>${existing ? 'Edit weigh-in' : 'Add weigh-in'}</h3>
    <div class="weigh-row"><label>Weight<input id="ws-w" data-pending class="num" inputmode="decimal" value="${existing ? fmtNum(existing.weight) : ''}" placeholder="lb" autocomplete="off"></label>
      <label>Date<input id="ws-d" type="date" value="${date}" max="${todayKey()}"></label></div>
    <div id="ws-err" class="err small"></div>
    <div class="actions">${existing ? '<button class="danger" data-a="del">Delete</button>' : '<button data-a="cancel">Cancel</button>'}<button class="primary" data-a="save">Save</button></div>`,
  async (e) => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'cancel') return closeSheet();
    if (a.dataset.a === 'del') { closeSheet(); if (await confirmSheet(`Delete the ${fmtDay(existing.date)} weigh-in?`)) { S.wi.delete(existing.id); await db.remove('weighins', existing.id); refreshWeighViews(); } return; }
    const ok = await saveWeighIn(sheet.querySelector('#ws-w').value, sheet.querySelector('#ws-d').value, existing, sheet.querySelector('#ws-err'));
    if (ok) refreshWeighViews();
  }, null, null, { top: true });
  sheet.querySelector('#ws-w').focus();
}
function refreshWeighViews() { if (onView('#/progress')) renderProgress(); else if (location.hash === '' || location.hash === '#/' || location.hash.startsWith('#/?')) renderHome(); }
async function saveWeighIn(rawWeight, date, existing, errEl) {
  const weight = parseWeight(rawWeight);
  const fail = (msg) => { if (errEl) errEl.textContent = msg; return false; };
  if (weight === null || weight <= 0 || weight > 1500) return fail('Enter your weight in lb.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return fail('Pick a date.');
  if (date > todayKey()) return fail('That date is in the future.');
  const clash = weighByDate(date);
  const ops = [];
  if (clash && (!existing || clash.id !== existing.id)) {
    closeSheet();
    const replace = await confirmSheet(`You already weighed in on ${fmtDay(date)} (${fmtNum(clash.weight)} lb). Replace it with ${fmtNum(weight)} lb?`, 'Replace');
    if (!replace) return false;
    if (existing) { S.wi.delete(existing.id); ops.push({ store: 'weighins', del: existing.id }); }
    existing = clash;
  }
  closeSheet();
  const rec = existing ? { ...existing, date, weight, updatedAt: nowIso() } : { id: db.uid(), date, weight, createdAt: nowIso(), updatedAt: nowIso() };
  S.wi.set(rec.id, rec);
  ops.push({ store: 'weighins', put: rec });
  await db.batch(ops);
  return true;
}

// ============================================================
// Settings, backup and import
// ============================================================
function daysSince(iso) { return iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null; }
function backupText() {
  const d = daysSince(META.lastBackup);
  if (d === null) return 'Never backed up';
  if (d === 0) return 'Backed up today';
  return `Last backup ${d} day${d === 1 ? '' : 's'} ago`;
}
const needsBackup = () => S.wo.size > 0 && (META.lastBackup === null || daysSince(META.lastBackup) >= 14);

function renderSettings(msg) {
  const swatch = ([id, name, desc, bg, card, a1, a2]) => `<button class="swatch${META.theme === id ? ' on' : ''}" data-act="theme" data-theme-id="${id}" style="background:${bg};border-color:${META.theme === id ? a1 : 'transparent'}">
      <span class="sw-card" style="background:${card}"><i style="background:${a1}"></i><i style="background:${a2}"></i></span>
      <span class="sw-name" style="color:${['#000000', '#141618', '#1A1411', '#0E1A28', '#160F29'].includes(bg) ? '#F5F5F5' : '#1B1F24'}">${esc(name)}</span></button>`;
  app.innerHTML = topbar('Settings', '#/', 'Home') + `<main>
    <div class="section-label">Theme</div>
    <div class="swatches">${THEMES.map(swatch).join('')}</div>
    ${plaqueUnlocked() && META.plaqueSeen ? `<div class="section-label">Unlocked</div>
    <div class="card">
      <label class="toggle-row"><span class="grow"><span class="t-label">Golden plaque</span><span class="t-hint">Earned by lifting ${PLAQUE_LB.toLocaleString()} lb in total (weight × reps, every rep). Your total: ${Math.round(liftedTotal()).toLocaleString()} lb. It stays while your history adds up to that.</span></span>
        <input type="checkbox" class="switch" data-pref="plaqueOn"${META.plaqueOn !== false ? ' checked' : ''}></label>
    </div>` : ''}
    <div class="section-label">Calendar</div>
    <div class="card">
      <div class="toggle-row"><span class="grow"><span class="t-label">Week starts on</span></span>
        <div class="seg seg-inline" role="group" aria-label="Week starts on">
          <button data-act="week-start" data-ws="mon" class="${META.weekStart !== 'sun' ? 'on' : ''}">Monday</button>
          <button data-act="week-start" data-ws="sun" class="${META.weekStart === 'sun' ? 'on' : ''}">Sunday</button></div></div>
      <label class="toggle-row"><span class="grow"><span class="t-label">Weekly streak</span><span class="t-hint">Weeks in a row with at least one workout, shown on the home screen</span></span>
        <input type="checkbox" class="switch" data-pref="showStreak"${META.showStreak ? ' checked' : ''}></label>
    </div>
    <div class="section-label">Tracking</div>
    <div class="card">
      <label class="toggle-row"><span class="grow"><span class="t-label">Body weight tracking</span><span class="t-hint">Turns weigh-ins and body weight charts on or off across the app. Weigh-ins you've logged are kept.</span></span>
        <input type="checkbox" class="switch" data-setting="weighHome"${SETTINGS.weighHome ? ' checked' : ''}></label>
      <label class="toggle-row"><span class="grow"><span class="t-label">Lifetime totals</span><span class="t-hint">A Lifetime tab in Progress with your all-time totals.</span></span>
        <input type="checkbox" class="switch" data-setting="lifetime"${SETTINGS.lifetime ? ' checked' : ''}></label>
    </div>
    <div class="section-label">Fields to show</div>
    <div class="card">
      ${SETTING_LABELS.map(([k, label, hint]) => `<label class="toggle-row"><span class="grow"><span class="t-label">${esc(label)}</span><span class="t-hint">${esc(hint)}</span></span>
        <input type="checkbox" class="switch" data-setting="${k}"${SETTINGS[k] ? ' checked' : ''}></label>`).join('')}
      <p class="faint small" style="margin:10px 0 0">Exercise, weight and reps are always shown. Turning a field off only hides it; anything already logged is kept.</p>
    </div>
    <div class="section-label">Advanced</div>
    <div class="card">
      ${ADVANCED_LABELS.map(([k, label, hint]) => `<label class="toggle-row"><span class="grow"><span class="t-label">${esc(label)}</span><span class="t-hint">${esc(hint)}</span></span>
        <input type="checkbox" class="switch" data-setting="${k}"${SETTINGS[k] ? ' checked' : ''}></label>`).join('')}
      <p class="faint small" style="margin:10px 0 0">Off by default. Turning one off just hides it: anything you logged with it stays saved and comes back when you switch it on. While off, its history is combined into the level above (e.g. all machines together).</p>
    </div>
    <div class="section-label">Data</div>
    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><span>${plural(S.wo.size, 'workout')} on this phone</span>
        <span class="small ${needsBackup() ? 'warn' : 'muted'}">${esc(backupText())}</span></div>
      <button class="primary block" data-act="export">Export backup</button>
      <p class="faint small" style="margin:10px 0 0">Saves one .zip file. Choose “Save to Files” to keep a copy. Inside are spreadsheet (CSV) tables linked by ID, which open in Numbers, Excel or Google Sheets. Optional: your data is already saved on this phone as you go. A backup is a spare copy you keep yourself, useful if you ever get a new phone or delete the app.</p>
      <button class="block" data-act="import" style="margin-top:12px">Import backup</button>
      <input type="file" id="import-file" accept=".zip,.csv,application/zip,text/csv" hidden>
      <p class="faint small" style="margin:8px 0 0">Reads a Lift Log backup (.zip) or an older CSV export. Nothing on the phone is deleted; you'll see what changes before anything is saved.</p>
      <div id="export-msg" class="small muted" style="margin-top:8px">${msg ? esc(msg) : ''}</div>
    </div>
    <div class="section-label">About</div>
    <button class="list-item" id="release-notes" data-nav="#/notes"><div class="grow"><div class="title">Release notes</div>
      <div class="sub">What's new in each version · latest ${esc(RELEASE_NOTES[0].v)}</div></div><span class="chev">›</span></button>
    <p class="faint small" style="text-align:center;margin-top:24px">Lift Log ${esc(APP_VERSION)}${ENV === 'dev' ? ' · DEV copy (separate data from the real app)' : ''}</p>
  </main>`;
}

const backupState = () => ({
  exercises: [...S.ex.values()], workouts: [...S.wo.values()], activities: [...S.act.values()], merges: [...S.merges.values()], weighins: [...S.wi.values()],
  settings: SETTINGS, prefs: { theme: META.theme, weekStart: META.weekStart, showStreak: META.showStreak }, appVersion: APP_VERSION
});

async function exportBackup() {
  const name = `lift-log-${ENV === 'dev' ? 'DEV-' : ''}${localDateValue(nowIso())}.zip`;
  const { blob } = buildExportZip(backupState());
  const file = new File([blob], name, { type: 'application/zip' });
  let done = false;
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); done = true; }
  } catch (err) {
    if (err && err.name === 'AbortError') return 'Export cancelled.';
  }
  if (!done) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  META.lastBackup = nowIso();
  await saveMeta();
  return `Exported ${name}.`;
}

async function importFromFile(file) {
  let incoming, plan;
  try {
    incoming = await readImportFile(file, backupState());
    plan = planImport(backupState(), incoming);
  } catch (err) {
    await choiceSheet('Couldn\'t import that file', esc(err.message || String(err)), [{ label: 'OK', value: true, kind: 'primary' }]);
    return;
  }
  const s = plan.summary;
  const row = (label, c) => `<tr><td>${label}</td><td>${c.new}</td><td>${c.updated}</td><td>${c.unchanged}</td></tr>`;
  const notes = [];
  if (incoming.format === 'csv') notes.push('Older CSV file: exercises and variants are matched by name. Workouts already on the phone are skipped.');
  if (plan.skippedRows) notes.push(`${plan.skippedRows} rows belong to workouts already on this phone and were skipped.`);
  if (plan.possibleDuplicates.length) notes.push(`Possible duplicates (same name, different record): ${plan.possibleDuplicates.slice(0, 5).join(', ')}${plan.possibleDuplicates.length > 5 ? '…' : ''}. You can combine them with Merge afterwards.`);
  const nothing = !plan.ops.length;
  const go2 = await choiceSheet('Import backup?', `<table class="imp-table"><tr><th></th><th>New</th><th>Updated</th><th>Same</th></tr>
      ${row('Workouts', s.workouts)}${row('Exercises', s.exercises)}${row('Cardio activities', s.activities)}${row('Weigh-ins', s.weighins)}</table>
      ${notes.map((n) => `<span class="imp-note">${esc(n)}</span>`).join('')}${nothing ? '<span class="imp-note">Everything in this file is already on the phone.</span>' : ''}`,
  nothing ? [{ label: 'OK', value: null, kind: 'primary' }] : [{ label: 'Import', value: true, kind: 'primary' }, { label: 'Cancel', value: null }]);
  if (!go2) return;
  await db.batch(plan.ops);
  await loadAll();
  checkPlaque().catch(() => {});
  if (onView('#/settings')) renderSettings(`Imported: ${s.workouts.new} new and ${s.workouts.updated} updated workouts.`);
}

// ============================================================
// Event wiring (one listener for the whole app)
// ============================================================
app.addEventListener('click', async (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) { if (await okToLeave()) go(nav.dataset.nav); return; }
  const day = e.target.closest('[data-day]');
  if (day && !day.disabled) { openDaySheet(day.dataset.day); return; }
  const a = e.target.closest('[data-act]');
  if (!a || a.disabled) return;
  const act = a.dataset.act;
  if (act === 'start-workout') return openStartSheet();
  if (act === 'weigh-save') {
    const ok = await saveWeighIn(document.getElementById('hw-w').value, document.getElementById('hw-d').value, null, document.getElementById('hw-err'));
    if (ok) renderHome();
    return;
  }
  if (act === 'weigh-open') { if (SETTINGS.weighHome) META.progTab = 'weight'; saveMeta(); return go('#/progress'); }
  if (act === 'cal-prev') { calOffset--; return renderHome(); }
  if (act === 'cal-next') { calOffset = Math.min(0, calOffset + 1); return renderHome(); }
  // preference taps: update the screen first, then save in the background
  if (act === 'cal-view') { META.calView = a.dataset.view; calOffset = 0; renderHome(); return saveMeta(); }
  if (act === 'streak') { META.calView = 'year'; calOffset = 0; renderHome(); window.scrollTo(0, 0); return saveMeta(); }
  if (act === 'lib-tab') { if (!(await okToLeave())) return; document.getElementById('new-ex').value = ''; META.libTab = a.dataset.tab; renderLibrary(); return saveMeta(); }
  if (act === 'lib-add') return libraryAdd();
  if (act === 'export') { const m = await exportBackup(); if (onView('#/settings')) renderSettings(m); return; }
  if (act === 'import') return document.getElementById('import-file').click();
  if (act === 'theme') { META.theme = a.dataset.themeId; applyTheme(META.theme); renderSettings(); return saveMeta(); }
  if (act === 'week-start') { META.weekStart = a.dataset.ws; renderSettings(); return saveMeta(); }
  if (onView('#/progress')) return onProgressAction(act, a);
  if (onView('#/exercise/')) return onExerciseAction(act, a);
  if (onView('#/activity/')) return onActivityAction(act, a);
  if (onView('#/workout/')) return onWorkoutAction(act, a);
});

function onAnyInput(e) {
  const el = e.target;
  if (onView('#/workout/')) return onWorkoutInput(el);
  if (onView('#/exercise/')) return onExerciseInput(el);
  if (onView('#/activity/') && el.dataset.actfield === 'name') document.querySelector('.topbar h1').textContent = el.value.trim() || ' ';
}
app.addEventListener('input', onAnyInput);
app.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'prog-ex') { META.progressKey = el.value; await saveMeta(); renderProgress(); return; }
  if (el.id === 'import-file') { const f = el.files && el.files[0]; el.value = ''; if (f) await importFromFile(f); return; }
  const k = el.dataset.setting;
  if (k) { SETTINGS[k] = el.checked; await saveSettings(); return; }
  const p = el.dataset.pref;
  if (p) { META[p] = el.checked; await saveMeta(); return; }
  if (onView('#/exercise/') && (el.dataset.exfield || el.dataset.vfield)) return onExerciseChange(el);
  if (onView('#/activity/') && el.dataset.actfield) return onActivityChange(el);
  if (el.tagName === 'SELECT' || el.type === 'date' || el.type === 'time') onAnyInput(e);
});

app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'new-ex') { e.preventDefault(); libraryAdd(); }
  if (e.target.id === 'new-var') { e.preventDefault(); onExerciseAction('var-add', e.target); }
  if (e.target.id === 'hw-w') { e.preventDefault(); app.querySelector('[data-act="weigh-save"]').click(); }
  if (e.target.dataset.exfield || e.target.dataset.vfield || e.target.dataset.actfield) { e.preventDefault(); e.target.blur(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'lvl-q') { // an exact match, else the first button (Add / Unhide / the top match)
    e.preventDefault();
    const q = e.target.value.trim(); if (!q) return;
    const list = document.querySelector('#lvl-list');
    const hit = [...list.querySelectorAll('[data-lpick]')].find((b) => b.dataset.lpick && nameKey(b.textContent) === nameKey(q)) || list.querySelector('button');
    if (hit) hit.click();
  }
  if (e.key === 'Enter' && e.target.id === 'pick-q') {
    e.preventDefault();
    const first = document.querySelector('#pick-list button');
    if (first) first.click();
  }
});
// lets :active (the pressed look) work on iPhone
document.addEventListener('touchstart', () => {}, { passive: true });

// ============================================================
// Start up
// ============================================================
// ============================================================
// Updates and release notes (v0.11)
// The running copy remembers its version in META.lastVersion. When a newer copy starts up, it shows a
// banner (See the release notes / Dismiss) and the notes for every version since the last one.
// If an update lands while the app is open, the old copy shows the banner instead; both buttons
// reload into the new version, and the new copy picks up the choice from sessionStorage.
// ============================================================
const verParts = (v) => String(v || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
function cmpVer(a, b) {
  const x = verParts(a), y = verParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
const NOTES_BEFORE = 'v0.10.0'; // the last version without release notes: where existing users are coming from
const AFTER_UPDATE_KEY = 'liftlog-after-update-' + ENV;
const noteItems = (n) => n.items.map((x) => (typeof x === 'string' ? { text: x } : x)).filter((x) => !x.unlock || (x.unlock === 'plaque' && plaqueUnlocked()));
const noteDate = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Before Dec 2026');
function notesHtml(list) {
  return list.map((n) => `<section class="rn">
      <div class="rn-head"><b>${esc(n.v)}</b> <span class="rn-title">${esc(n.title)}</span><span class="rn-date">${esc(noteDate(n.date))}</span></div>
      <ul>${noteItems(n).map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul></section>`).join('');
}
// Versions after `from`, up to the one running now.
const notesSince = (from) => RELEASE_NOTES.filter((n) => cmpVer(n.v, from) > 0 && cmpVer(n.v, APP_VERSION) <= 0);

// Settings → Release notes: the full list on its own screen (v0.11.1). Back always returns to Settings.
function renderNotes() {
  window.scrollTo(0, 0);
  app.innerHTML = topbar('Release notes', '#/settings', 'Settings') + `<main><div class="card notes-card">${notesHtml(RELEASE_NOTES)}</div></main>`;
}
function showWhatsNew(from) {
  const list = notesSince(from);
  openSheet(`<h3>What's new</h3><div class="notes-card in-sheet">${notesHtml(list.length ? list : RELEASE_NOTES.slice(0, 1))}</div>
    <div class="stack"><button class="primary block" data-wn="all">See all release notes</button><button class="block" data-wn="dismiss">Dismiss</button></div>`,
  (e) => {
    const b = e.target.closest('[data-wn]');
    if (!b) return;
    closeSheet();
    if (b.dataset.wn === 'all') go('#/notes');
  });
}
function updateBanner(onPick) {
  document.getElementById('update-banner')?.remove();
  const el = document.createElement('div');
  el.id = 'update-banner';
  el.className = 'update-banner';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="ub-text">Lift Log was updated</span>
    <span class="ub-actions"><button data-ub="notes">See the release notes</button><button data-ub="dismiss">Dismiss</button></span>`;
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-ub]'); if (b) onPick(b.dataset.ub, el); });
  document.body.appendChild(el);
}
// The new version took over while this (older) copy is on screen: either button reloads into it.
function showUpdateBanner() {
  updateBanner(async (choice) => {
    if (!(await okToLeave())) return; // never lose typed text
    try { sessionStorage.setItem(AFTER_UPDATE_KEY, choice); } catch (e) { /* the new copy will show its banner instead */ }
    location.reload();
  });
}
// Runs in the new copy at start-up.
async function checkVersion() {
  let choice = null;
  try { choice = sessionStorage.getItem(AFTER_UPDATE_KEY); sessionStorage.removeItem(AFTER_UPDATE_KEY); } catch (e) { /* ignore */ }
  let from = META.lastVersion;
  if (from === APP_VERSION) return;
  const hasData = S.wo.size > 0 || S.ex.size > 0 || S.act.size > 0 || S.wi.size > 0;
  if (!from) from = hasData ? NOTES_BEFORE : null; // brand-new users don't need "what's new"
  META.lastVersion = APP_VERSION; await saveMeta();
  if (!from || cmpVer(APP_VERSION, from) <= 0) return;
  if (choice === 'dismiss') return;
  if (choice === 'notes') return showWhatsNew(from);
  updateBanner((pick, el) => { el.remove(); if (pick === 'notes') showWhatsNew(from); }); // already running the new version: nothing to reload
}
// Which version the active service worker serves (null if it can't say: older workers).
function workerVersion(timeout = 1500) {
  return new Promise((resolve) => {
    const sw = navigator.serviceWorker.controller;
    if (!sw) return resolve(null);
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), timeout);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data && e.data.version || null); };
    try { sw.postMessage({ type: 'version' }, [ch.port2]); } catch (e) { clearTimeout(t); resolve(null); }
  });
}

async function loadAll() {
  const [exs, wos, acts, merges, wis, st, mt] = await Promise.all([db.getAll('exercises'), db.getAll('workouts'), db.getAll('activities'), db.getAll('merges'), db.getAll('weighins'), db.get('meta', 'settings'), db.get('meta', 'meta')]);
  if (st) SETTINGS = { ...DEFAULT_SETTINGS, ...st.value };
  if (mt) META = { ...META, ...mt.value };
  S.ex.clear(); S.wo.clear(); S.act.clear(); S.merges.clear(); S.wi.clear();
  wis.forEach((x) => S.wi.set(x.id, x));
  META.wLines = { actual: true, trend: true, ...(META.wLines || {}) };
  // normalize on load, so every record in memory has the current shape (missing new fields filled in)
  exs.forEach((x) => S.ex.set(x.id, normalizeExercise(x)));
  wos.forEach((x) => S.wo.set(x.id, normalizeWorkout(x)));
  acts.forEach((x) => S.act.set(x.id, x));
  merges.forEach((x) => S.merges.set(x.id, x));
}

async function boot() {
  await loadAll();
  applyTheme(META.theme);
  route();
  checkPlaque().catch(() => {}).then(() => checkVersion()).catch(() => {}); // a plaque reveal goes first
  db.requestPersistence();
  try { indexedDB.deleteDatabase('liftlog-test'); localStorage.removeItem('liftlog-test-checks'); } catch (e) { /* ignore */ }
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      // check for a new version whenever the app comes back to the screen
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', async () => {
      if (!hadController) return;
      if (await workerVersion() === APP_VERSION) return; // this page already runs the new version (it loaded fresh)
      showUpdateBanner();
    });
  }
}
boot().catch((err) => { app.innerHTML = `<div class="empty">Something went wrong loading your data: ${esc(err.message)}</div>`; });

// for automated testing
window.__liftlog = {
  S, get SETTINGS() { return SETTINGS; }, get META() { return META; }, progressPoints, repPRs, doMerge, undoMerge, loadAll,
  backupState, vetName, route, APP_VERSION, liftedTotal, repsToPlaque, workoutTotals, workoutPRs, lifetimeTotals, plaqueUnlocked, checkPlaque, saveWeighIn, checkVersion, showUpdateBanner, notesSince, cmpVer, RELEASE_NOTES, saveMeta, entryKey, keyName, pendingEntry
};
