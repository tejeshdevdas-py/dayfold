# Calendar connections and shared projects

Open **Settings → Calendars & sharing**. All changes are manual. Calendar connections work without a Dayfold account. Shared projects require signed-in users on the same Supabase installation.

## Set up calendars

Use HTTPS or a provider-approved local development origin. Allow pop-ups. Public client IDs can be entered in Connections or supplied as `googleCalendarClientId` and `outlookClientId` on `DayfoldConfig` before deployment. Never paste an app secret or refresh token. Supabase Google sign-in and calendar access are separate grants.

### Google Calendar

1. In Google Cloud, enable the Calendar API, configure the OAuth consent screen and add test users while your app is in testing.
2. Create a **Web application** OAuth client. Add the exact JavaScript origin, such as `https://tejeshdevdas-py.github.io` or `http://localhost:4173`. Use a dedicated origin for deployments with unrelated sites. Complete Google's applicable verification before opening access publicly.
3. Paste the public ID ending in `.apps.googleusercontent.com`. Choose **Continue with Google**. The official Google Identity Services script loads on the connection page. Grant `calendar.events.owned` and `calendar.calendars.readonly`. [Google setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) · [Browser token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model)

### Microsoft Outlook

1. Register an application in Microsoft Entra ID. For this deployment's `common` authority, choose organizational directories and personal Microsoft accounts. Add delegated Microsoft Graph **Calendars.ReadWrite** permission.
2. Under **Single-page application**, register the exact redirect shown on screen. For the hosted app use `https://tejeshdevdas-py.github.io/dayfold/calendar-auth.html`. Development can use `http://localhost:4173/calendar-auth.html`. Use the same hostname to open Dayfold.
3. Enter the application client ID. The popup returns a state-bound authorization code. Dayfold uses S256 PKCE and requests no offline access. [Authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) · [Event editing](https://learn.microsoft.com/en-us/graph/api/event-update?view=graph-rest-1.0)

### Review changes

Connect one primary calendar per tab. Review up to 500 events in the next 30 days. Choose **Add task** to import an event, or select a scheduled task and confirm **Create event**. Dates without a time create single-day, all-day events. Times follow the device time zone. Timed tasks without an estimate use 30 minutes.

Choose **Compare** on a link and review the current versions. **Use calendar** replaces the task title, schedule and duration. **Use task** writes those fields back after confirmation and a version check. Guest meetings, recurring events and protected events are import-only. The planner uses the first day of a multi-day all-day event. Untitled events, oversized titles and timed events longer than a day are omitted. An unscheduled or completed task cannot be published. Notes, participants, reminders and attachments stay separate. Unlinking or deleting a task leaves its event intact. Refresh after an interrupted write before retrying.

The browser stores public client IDs locally. Short-lived tokens stay in memory until the tab closes, the planner account changes or you disconnect. Disconnect drops the current session. Revoke the grant in your provider's account settings to remove authorization. The private planner stores imported fields, event IDs and a calendar identifier digest. These follow normal planner backup and sync rules. The Google callback needs its own CSP as shipped, and popup flows require compatible opener policies.

## Shared projects

Apply the [Supabase migrations](supabase/README.md) including `20261227000004_sharing.sql`. Each signed-in user can open **Shared projects** to find their own invitation ID. Supply it privately to a project owner. Owners can create a separate list or explicitly copy a personal project's task titles, dates and completion states. Copies are independent of the personal planner.

The owner chooses **Invite editor**, enters the recipient's ID and confirms. The recipient chooses **Refresh** and accepts or declines. No email is sent. Pending members can see the project name and owner ID. Accepted members can rename and edit the project. Owners alone can invite, revoke and delete. Use **Refresh** to see changes. If another member changed the project, copy any unsaved text, reopen the latest version and apply the edit again.

Shared lists are stored as readable data for project members and server administrators. They are separate from personal encrypted planners. A project can contain 500 tasks and 32 editors or pending invitations. Each user may own 100 projects. Deleting the owner's account deletes their shared projects. Shared data is outside personal backups.

## Local checks

Run `node --test tests/connections.test.cjs`, `node tests/sharing.cjs` and `node tests/connections-browser.cjs` after installing the project's development dependencies and Chromium. These checks use a local database and intercepted provider endpoints. Verify real OAuth approvals on your own deployment before handing it to users.
