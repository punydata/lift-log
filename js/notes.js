// Release notes, newest first. Shown in Settings → Release notes, and after an update
// (only the versions the phone is picking up). Plain words, one line per change.
// An item can be { text, unlock: 'plaque' }: shown only once that hidden unlock is earned
// (hidden unlocks are never mentioned before then).
export const RELEASE_NOTES = [
  { v: 'v0.12.1', date: '2026-12-09', title: 'Variants on the spot, quicker update message', items: [
    'With Variants on, adding an exercise always shows the variant step, even for an exercise with no variants yet, so you can add one right in the workout (or tap No variant).',
    'The update message now puts Dismiss first and highlighted; the release notes button sits below it.'
  ] },
  { v: 'v0.12.0', date: '2026-12-09', title: 'Subvariants on the spot, workouts without a time', items: [
    'With Subvariants on, picking a variant in a workout now always shows the subvariant step, so you can add a new subvariant right there (or tap None).',
    'The start time can be cleared: tap Clear next to Start time. Handy for typing in old workouts when you don\'t know the time.',
    'A workout with no start time shows no duration and isn\'t counted in Lifetime time training.'
  ] },
  { v: 'v0.11.1', date: '2026-12-08', title: 'Tidier release notes', items: [
    'Release notes now open on their own screen from a button in Settings, instead of a long list at the bottom.'
  ] },
  { v: 'v0.11.0', date: '2026-12-08', title: 'Release notes', items: [
    'Release notes in Settings, with everything added so far.',
    'When an update arrives you can see what\'s new or dismiss it. Either way the app refreshes itself to the new version.'
  ] },
  { v: 'v0.10.0', date: '2026-12-08', title: 'Incline grade', items: [
    'New option: Settings → Advanced → Incline grade (off by default).',
    'Lifts with "incline" in the name get an Incline box: log the bench angle in degrees or as a numbered setting, once per exercise.',
    'It fills in with what you used last time, and shows in Last 3 sessions, the workout summary and backups.',
    'Different inclines still count as the same lift for PRs and Progress.'
  ] },
  { v: 'v0.9.2', date: '2026-12-03', title: 'Workout summary and Lifetime totals', items: [
    'Finishing a workout opens a summary: date, start and end time, duration, and a clean table of sets for each exercise, with PRs marked.',
    'Finished workouts have a View summary button.',
    'Progress → Lifetime: your all-time workouts, days trained, time, sets, reps, weight lifted and cardio totals, plus a couple of records. Turn it on or off in Settings → Tracking.',
    'Settings → Tracking → Body weight tracking turns weigh-ins and body weight charts on or off across the whole app. Logged weigh-ins are kept.'
  ] },
  { v: 'v0.8.1', date: '2026-12-02', title: 'Small improvements', items: [
    { text: 'New wording on the golden plaque reveal.', unlock: 'plaque' }
  ] },
  { v: 'v0.8.0', date: '2026-12-02', title: 'Small improvements', items: [
    'Behind-the-scenes improvements.',
    { text: 'Hidden unlock: the golden plaque, earned by lifting 1,000,000 lb in total. You can turn it on or off in Settings.', unlock: 'plaque' }
  ] },
  { v: 'v0.7.3', date: '2026-12-02', title: 'Easier exercise picking', items: [
    'Adding an exercise works the same way at every step (variant, subvariant, machine): search, pick, or add a new one on the spot.',
    'Back goes up one step instead of starting over.',
    'Every step has a "none" choice, and you can add a variant mid-workout.',
    'Picked the wrong thing? Use the exercise\'s ⋯ menu → Change exercise or variant. Your sets and notes are kept.'
  ] },
  { v: 'v0.7.2', date: '2026-12-02', title: 'Back button fix', items: [
    'The top bar with Back stays on screen while you scroll.',
    'Back and Cancel stay pinned at the bottom of long pop-ups.'
  ] },
  { v: 'v0.7.1', date: '2026-12-01', title: 'Info button fix', items: [
    'Fixed the ⓘ info buttons.'
  ] },
  { v: 'v0.7.0', date: '2026-12-01', title: 'Weigh-ins, machines and subvariants', items: [
    'Weigh-ins: log your body weight from the home screen (one per day).',
    'Progress → Body weight: chart with your actual weight and a smoothed trend, plus your rate in lb per week.',
    'Optional Subvariants (e.g. Barbell → Close-Grip) and Machines (for variants named "Machine"), in Settings → Advanced.',
    'Progress: pick a lift by searching and tapping through its variants.',
    'Typed something but didn\'t press Add or Save? The app asks before you leave, so nothing gets lost.'
  ] },
  { v: 'v0.6.0', date: '2026-12-01', title: 'Cardio, themes and a new home screen', items: [
    'Cardio: start a Cardio workout or add cardio to a weights workout (minutes, miles, calories).',
    'New home screen: calendar (week, month, year), weekly streak, resume banner.',
    '9 themes, in Settings.',
    'New set type: Force Reps.',
    'Your library is your own: build your exercises and variants, with a check that stops duplicates.',
    'Merge exercises or variants (with undo), and hide ones you no longer use.',
    'Backups are one .zip file of spreadsheets you can export and import.',
    'Tap things to see the detail: calendar days, chart points, PRs and past sessions.'
  ] },
  { v: 'v0.5.3', date: '', title: 'The first versions', items: [
    'Log weights workouts: exercises, variants, sets with weight and reps.',
    'Set types (Warmup, Drop Set, Superset, Myo-rep Match), plus ROM and RPE on each set.',
    'Notes, and your last 3 sessions for each exercise while you log.',
    'Progress charts (heaviest set or best estimated max) and rep PRs.',
    'Works offline as a home-screen app, with your data saved on your phone.'
  ] }
];
