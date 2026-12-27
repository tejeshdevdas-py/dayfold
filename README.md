# Dayfold

A daily planner that runs in your browser and works offline. Collect loose tasks in Inbox, choose what to do today, and keep the evening separate. Dayfold is an independent, open-source take on the Things 3 workflow, with original code and artwork.

**[Open Dayfold](https://tejeshdevdas-py.github.io/dayfold/)** · [Phone layout](docs/mobile.png) · [Performance measurements](docs/performance.md)

![Dayfold's Today view with project progress, daytime tasks and evening tasks](docs/today.png)

## Start planning

1. Open the app and explore the example tasks. Choose **Settings → Clear sample data** for a fresh planner. Any tasks you added or edited will stay.
2. Press **N** to capture a task. Pick a project, date, optional time and deadline. Add notes, tags or a checklist.
3. Use **Today** for the day’s work. A task appears when its start date or deadline arrives, whichever comes first. Overdue work carries forward.
4. Open **Upcoming** to see future plans, **Anytime** for available work or **Someday** for ideas. Search with **Ctrl K** or **⌘ K**.
5. Check off tasks to move them to **Logbook**. Use **Undo** to reverse the last change. Deleted tasks stay in **Trash** until you remove them permanently.

Choose **View** to sort or filter a list. In manual order, drag within a section or use the task menu to move a task up or down. To edit or delete a project, open it and use the menu next to **View**. Deleting a project keeps its tasks.

Daily, weekday, weekly and monthly repeats create the next occurrence when you complete a task. Missed intervals are skipped. A monthly task scheduled for the 31st uses the last available day of a short month and returns to the 31st when possible. Reopening an older completion keeps its successor intact. Use Undo immediately if the completion was accidental.

## Your data

Tasks and projects live in this browser’s local storage. Dayfold has no account, analytics, sync server or background reminder service. Task times are planning labels. The app caches its files after a successful visit on HTTPS or localhost. Browser settings and available storage can affect offline access.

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
npm run test:browser
npm run test:accessibility
npm run test:endurance
```

Set `BROWSER` to `firefox` or `webkit` for another browser suite. Set `BROWSER_CHANNEL` to `chrome` or `msedge` to use that installed browser for Chromium tests. See [Contributing](CONTRIBUTING.md) for the application layout, testing and deployment.

## License

Dayfold code, illustrations and icons use the [MIT license](LICENSE). The bundled Inter typeface uses the [SIL Open Font License 1.1](INTER-LICENSE.txt). Dayfold is independent of Cultured Code and has no access to Things accounts or data.
