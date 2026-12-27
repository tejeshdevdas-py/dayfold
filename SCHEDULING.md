# Scheduling and alerts

## Plan a task

Open a task and choose **Find a free time**. Pick a workday range, set an estimate and choose **Find available times**. The first opening on each of up to four dates is shown, starting at the selected day or today and looking ahead 14 days. The search uses 15-minute steps, keeps the full task inside the chosen hours and checks active timed tasks across time zones. Tasks without estimates use 30 minutes. All-day tasks do not reserve time. Pick an opening, review the date and press **Save changes**.

### Optional on-device time suggestion

If your browser supports the Prompt API and at least two openings fit before or on the deadline, choose **Suggest a time with AI**. Dayfold checks for an installed model only after you click. It requests no model download and makes no network request for this feature. If the browser lacks support, the model is unavailable or the answer is invalid, you can still select a time yourself.

The model sees only the duration and a numbered list of start times, task counts, estimated minutes and days left until the deadline. Titles, notes, exact dates, project names, account details and locations stay out of the prompt. Dayfold asks the model to balance lighter days against deadline pressure. It accepts only the number of an eligible opening, checks availability again and highlights the suggestion. Choose any listed time to fill the editor. Nothing changes in the planner until you save.

## Repeat a task

Choose **Repeat** on a dated task. Set an interval of 1–99 days, working days, weeks, months or years. Weekly patterns support multiple weekdays in Monday-first weeks. The first task keeps the date you chose. Subsequent occurrences follow the selected days. Leave the end date empty for an ongoing series. An end date includes that day.

Dayfold creates the next occurrence when you complete the current one. It skips missed dates, keeps the gap to the deadline and resets checklist progress. Calendar-based monthly and yearly repeats return to the original day after a shorter month or non-leap year. Choose **Count from completion** for work such as replacing filters 90 days after the last replacement. This option is unavailable for a list of fixed weekdays.

## Dictate a task

Open **Quick capture → Voice capture → Start dictation**. Review the transcript and parsed date before adding it. Try “Study every Monday and Wednesday at 9am” or “Review expenses every other Friday”. Recognition uses the browser language. Schedule parsing understands English phrases. Browser speech support varies and the browser may send audio to its own recognition provider. Dayfold does not store audio. Keyboard dictation and typing also work.

## Location alerts

In the task editor, expand **Location reminder**, choose arrival or departure, then set the coordinates and radius. **Use current location** fills the coordinates after browser permission. Saving the task activates monitoring. Choose departure if you want to leave your current location before the alert. Arrival can fire immediately if you are already there.

Keep Dayfold visible. The browser may pause location updates in hidden tabs or when the screen locks. Uncertain positions near the edge of the radius are ignored. If permission was reset, allow location and save the task again.

Coordinates stay in this browser’s local storage, separate from synced data and backups. Anyone with access to this browser profile may be able to read them. Dayfold removes the location after one alert or when you complete or delete the task. Repeating tasks need a new location for each occurrence. Choose **Off** and save to remove one place, or use **Location reminders** in the command palette to remove all saved locations for the current planner.

## Notification controls

The browser decides how many buttons to display. Tap a notification to see all three actions in Dayfold. Verify the task, then choose **Complete**, **Snooze 10 min** or **Reschedule**. Reschedule starts with tomorrow and lets you change the date and time before saving. Snoozes keep the original schedule and require Dayfold to be open on this device. Changing the task date or time cancels the snooze.

Notification actions check the active planner and reminder time. A stale or unrelated link cannot complete a task. Closed-app push notifications require a configured subscription and active Premium access.
