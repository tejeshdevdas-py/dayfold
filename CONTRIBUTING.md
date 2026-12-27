# Contributing to Dayfold

Use an isolated browser profile for development. Export a backup before trying experimental changes with a real planner.

## Where changes belong

- `model.js` validates snapshots, selects tasks for each view and advances recurring tasks. Treat a saved state as immutable. Keep civil date arithmetic independent of daylight saving time.
- `store.js` owns the browser snapshot, stale-write checks, recovery and change notifications. Never recover by replacing unreadable user data without confirmation.
- `sync.js` handles IndexedDB checkpoints, retries and conflict resolution. `cloud.js` connects the active account to Supabase. `preferences.js` presents sign-in, consent and reminder settings. Keep guest and account snapshots separate.
- `reminders.js` handles times and deduplication, `push.js` handles service worker notifications, and `calendar.js` writes calendar files. The [backend guide](supabase/README.md) covers migrations, testing and delivery.
- `app.js` owns view state, the editor, search and keyboard handling. It indexes the current snapshot and loads long lists incrementally. Pass user text through the escaping helper when constructing markup.
- `icons.js`, `styles.css`, `landscape.svg` and `mark.svg` provide the interface. Keep controls accessible with a keyboard and with reduced motion.
- `seed.js` holds fictional first-run data. Do not commit exported planners, private screenshots or browser profiles.
- `tools/serve.cjs` serves an allowlist of public files on loopback. `sw.js` caches the application shell on secure origins.

## Make a change

1. Create a branch and reproduce the behavior. Include a focused regression test for bug fixes.
2. Run the tests listed in the [README](README.md). For UI changes, check a narrow phone and a desktop window. Test long titles, empty lists and keyboard operation.
3. For performance changes, use [the benchmark tools](docs/performance.md). Report the workload, environment and measurements.
4. Submit a pull request explaining the change and how you checked it. Use fictional data in examples.

For a data format change, include a migration and tests with previous backups. For a new runtime asset, update both the service worker and the development server allowlist.

After updating the authentication client or bundler, run `npm run build:auth` and commit the regenerated files under `vendor/`. Only public connection settings belong in `config.js`. Keep test credentials fictional and run database tests on disposable data.

## Release

Serve the static app over HTTPS at a root or subdirectory URL ending in a slash. GitHub Pages can serve it from the root of `main`. Keep asset paths relative. Increment `VERSION` in `sw.js` when shipping changes to cached files. An update activates after older tabs close. Check a fresh installation and an offline reload before announcing a release.
