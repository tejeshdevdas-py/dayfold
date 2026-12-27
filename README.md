# Dayfold

A daily planner that runs in your browser and works offline. Collect loose tasks in Inbox, choose what to do today, and keep the evening separate. Dayfold is an independent, open-source take on the Things 3 workflow, with original code and artwork.

**[Open Dayfold](https://tejeshdevdas-py.github.io/dayfold/)** · [Phone layout](docs/mobile.png) · [Daily planning](docs/plan.png) · [Performance measurements](docs/performance.md)

![Dayfold's Today view with project progress, daytime tasks and evening tasks](docs/today.png)

## Start planning

1. Open the app and explore the example tasks. Choose **Settings → Clear sample data** for a fresh planner. Any tasks you added or edited will stay.
2. Press **N** to capture a task. Pick a project, date, optional time and deadline. Add a reminder, notes, tags or a checklist.
3. Use **Today** for the day’s work. A task appears when its start date or deadline arrives, whichever comes first. Overdue work carries forward.
4. Open **Upcoming** to see future plans, **Anytime** for available work or **Someday** for ideas. Search with **Ctrl K** or **⌘ K**.
5. Check off tasks to move them to **Logbook**. Use **Undo** to reverse the last change. Deleted tasks stay in **Trash** until you remove them permanently.

Choose **View** to sort or filter a list. In manual order, drag within a section or use the task menu to move a task up or down. To edit or delete a project, open it and use the menu next to **View**. Deleting a project keeps its tasks.

Daily, weekday, weekly and monthly repeats create the next occurrence when you complete a task. Missed intervals are skipped. A monthly task scheduled for the 31st uses the last available day of a short month and returns to the 31st when possible. Reopening an older completion keeps its successor intact. Use Undo immediately if the completion was accidental.

## Plan a week

- **Capture.** Press **Q** or choose the lightning bolt. Try `Call Nina tomorrow at 5pm ~45m #Office !high`. Check the preview and choose **Review** for more options. In the full editor, a typed title stays literal until you apply a suggestion.
- **Prioritize.** Open **Plan my day** to rank tasks, check for duplicates and see the next seven days against a daily limit. Tasks without estimates count as 30 minutes. Review the proposed dates for overdue and unscheduled work, deselect anything you want to leave alone, then apply the selection. Deadlines stay fixed.
- **Block time.** In **Calendar**, switch between day, week and month. Drag a task into a time slot or set its date, time and estimate in the editor. **Calendar → … → Export schedule (.ics)** makes a one-time copy of active, dated tasks, excluding untouched examples. Re-export to include changes.
- **Organize.** Use **Board** to move work through stages or **Priority matrix** to sort by importance and urgency. Add prerequisites in the editor to prevent completing a task too early. Save a filter with **View → Save a smart list**, or choose **… → Select tasks** for bulk changes.
- **Reuse a project.** Open **Templates** to start with a built-in project or save one of your own. Copies get fresh checklists and relative dates. Each active repeating series starts once. Attachments, reminder settings and tracked time stay with the original project.
- **Focus.** Run a Pomodoro or stopwatch, link it to a task, and use the full-screen view to work through its checklist. Hide the countdown if you prefer. Pause or finish to log time. A running timer belongs to this browser.
- **Review.** Track habits and streaks, break goals into milestones and open **Insights** for an activity heatmap, weekly or monthly reports and CSV downloads. **Plan my day** includes a weekly review and editable checklist suggestions.

Choose **Settings → Customize** for light, dark or system appearance, accent colors and sidebar shortcuts. On touchscreens, swipe right on a task title to toggle completion or left for its menu. Keyboard and button controls remain available. Animations respect your device’s reduced-motion preference.

Planning and checklist suggestions work offline using local rules. Optional AI suggestions use a compatible browser’s already installed language model. Only a click on the AI button submits the task title for a breakdown or aggregate counts for a weekly review to that on-device model. Dayfold does not download a model or call a hosted AI service. Review suggested steps before saving them.

Task notes support a Markdown preview. You can attach up to 12 files per task, 512 KiB each, with 1.5 MiB total per planner. Available browser storage may impose a lower limit. Backups and optional sync include the file contents.

## Reminders

Give a task a date and time, then choose when to be reminded. Dayfold saves the time zone shown in the editor. While the planner is open, a reminder can appear inside the app. Choose **Settings → Allow notifications** for browser alerts on supported devices. Sleeping devices and suspended tabs can delay alerts.

For alerts when Dayfold is closed, choose **Settings → Export calendar** and import the file into a calendar with alerts enabled. This copies future reminders once. Later edits and new occurrences need a new export. Premium accounts with a configured [Web Push worker](supabase/README.md) can choose **Enable background alerts** on each supported device.

## Free and Premium

| Feature | Free | Premium |
| --- | --- | --- |
| Local planning, recurring tasks and offline use | Yes | Yes |
| Calendar, boards, smart lists, templates and planning suggestions | Yes | Yes |
| Focus, habits, goals, insights and reports | Yes | Yes |
| In-app reminders and calendar export | Yes | Yes |
| Backups and access to your saved data | Yes | Yes |
| Cloud sync across devices | Locked | Yes |
| Background notifications | Locked | With a configured Web Push worker |

The [public app](https://tejeshdevdas-py.github.io/dayfold/) starts in free mode. Its optional Supabase service uses [team-only email delivery](https://supabase.com/docs/guides/auth/auth-smtp). The project administrator [grants Premium to individual accounts](supabase/README.md#manage-premium-access) for a fixed period or indefinitely. The database checks access on each sync request and before background delivery. Dayfold does not collect payments.

1. Choose **Dayfold Premium → Sign in** on the hosted site. To use a different backend, choose **Use my own project**. Local copies and forks start with **Connect a project** and can [set up their own Supabase service](supabase/README.md).
2. Open the sign-in link in the browser that requested it. Repeat on each device. You can also use email codes or Google if enabled by the project owner. Signing in alone creates no Premium grant.
3. After the administrator enables Premium, choose **Check access**. Review the planner you want to sync.

Signing in lets you review the next step. **Start sync** copies your planner to an empty account, including attachments, templates, habits, goals, time logs and planner settings. Untouched examples stay behind. **Open cloud planner** opens an existing account in its own workspace. Your original local planner stays separate and reappears when you sign out.

You can work offline after connecting. Dayfold checks for changes when you reconnect, return to the app or choose **Sync now**, and once a minute while running. Independent changes merge automatically. If both devices change the same item, review the conflicts and save a copy of pending edits before choosing which version to keep. Wait for **Synced** before signing out or clearing browser data.

If Premium expires, cloud sync and background alerts pause. Your device copy stays editable. **Premium locked → Export cloud backup** retrieves the last synced planner for your account. **Settings → Export backup** saves the current device copy, including unsynced edits. After renewal, choose **Check access** to resume sync.

**Upgrading to 3.0.** Export a backup first. Close older tabs and reopen Dayfold on every connected device before editing. Older clients can discard new task fields when saving. The 2.1 database needs no additional migration. Projects still on 2.0 need the [Premium migration and grants](supabase/README.md#manage-premium-access) before resuming cloud features. The source remains MIT licensed.

## Your data

Dayfold keeps planner snapshots in local storage and uses IndexedDB for sync checkpoints and reminder receipts. There are no analytics. The app caches its files after a successful visit on HTTPS or localhost. Browser settings and available storage can affect offline access.

If you connect a project, it handles authentication and stores the planner you agree to sync. Project administrators can read that data. Background alerts also register a device subscription. Notification text can appear on a lock screen. A normal sign-out removes the account copy from this browser. If another tab saves during sign-out, Dayfold keeps the changed copy for your next sign-in.

**Keep a backup.** Clearing site data, losing access to this browser profile or ending a private browsing session can remove the planner. In **Settings**, choose **Export backup**. Use **Import backup** on another device or origin to restore it. Import validates the file and asks before replacing the current planner. Undo history is local to the open tab.

Backups are plain JSON. Keep them private. Browser storage is shared by pages on the same origin. For a separate storage boundary, host Dayfold on a dedicated origin. The public demo, a local server and a file opened directly each have separate storage.

## Run locally

Open `index.html` directly in a modern browser for a quick look. For a stable local origin and offline installation, run the included server with Node.js 22 or later. No build or dependency installation is needed to run it.

```sh
git clone https://github.com/tejeshdevdas-py/dayfold.git
cd dayfold
npm start
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/). The server binds to loopback and reads the application files at startup. Restart it after editing files. Set `PORT` to change the port. Install the app using your browser's install or add-to-home-screen command where available.

## Shortcuts

| Action | Key |
| --- | --- |
| New task | N |
| Quick capture | Q |
| Command palette | Ctrl / ⌘ Shift K |
| Search | Ctrl / ⌘ K or / |
| Today, Inbox, Upcoming | 1, 2, 3 |
| Toggle sidebar | [ |
| Save an open task | Ctrl / ⌘ Enter |
| Undo and redo | Ctrl / ⌘ Z and Ctrl / ⌘ Shift Z |
| Shortcuts | ? |
| Close a menu or dialog | Esc |

## Develop and test

```sh
npm ci --ignore-scripts
npx playwright install chromium firefox webkit
npm test
npm run test:database
npm run test:browser
npm run test:cloud
npm run test:alerts
npm run test:studio
npm run test:accessibility
npm run test:endurance
```

Set `BROWSER` to `firefox` or `webkit` for the browser, workspace or sync suites. Set `BROWSER_CHANNEL` to `chrome` or `msedge` to use that installed browser for Chromium tests. The database and two-device tests run the migrations in PGlite. They simulate the hosted API and email provider. Alert tests simulate notification delivery. The planning tests cover offline rules and use a simulated model for the optional AI path. See [Contributing](CONTRIBUTING.md) for the application layout and [cloud setup](supabase/README.md) for worker tests and deployment.

## License

Dayfold code, illustrations and icons use the [MIT license](LICENSE). The bundled Inter typeface uses the [SIL Open Font License 1.1](INTER-LICENSE.txt). The bundled sign-in client includes [third-party license notices](vendor/AUTH-LICENSE.txt). Dayfold is independent of Cultured Code and has no access to Things accounts or data.
