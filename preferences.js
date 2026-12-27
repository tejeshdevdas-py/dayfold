// Account and alert controls are separate from editing tasks. No form accepts
// privileged credentials and no planner is uploaded as a side effect of login.
(() => {
  'use strict';
  function create({
    cloud,
    modal,
    openDialog,
    closeDialog,
    notify,
    report,
    download,
    settings,
    button,
    h,
    read,
  }) {
    let waitingEmail = '',
      working = false,
      reviewedGuest;
    const account = () => cloud.current();
    const label = (info) =>
      ({
        consent: 'Review sync',
        conflict: 'Review conflicts',
        synced: 'Synced',
        pending: 'Changes pending',
        offline: 'Offline',
        error: 'Sync paused',
        syncing: 'Syncing…',
        locked: 'Premium locked',
      })[info.status.state] || 'Account';
    const btn = (name, text, icon = '', kind = 'secondary') => button(name, text, icon, kind);
    const area = (heading, copy, actions) =>
      `<h3>${heading}</h3><p>${copy}</p><div class="actions">${actions}</div>`;
    function indicator() {
      const info = account();
      if (!info.email) return button('account', 'Dayfold Premium', 'lock', 'nav premium-entry');
      return button(
        'account',
        h(label(info)),
        info.status.state === 'locked' ? 'lock' : 'cloud',
        'nav sync-indicator',
        'title="' + h(info.email) + '"',
      );
    }
    function accountCard() {
      const info = account();
      if (info.email)
        return area(
          info.premium ? 'Dayfold Premium' : 'Dayfold account',
          h(info.email) + ' · ' + h(label(info)),
          info.status.state === 'locked'
            ? btn('account', 'View Premium', 'lock')
            : btn('account', 'Manage sync', 'cloud'),
        );
      return area(
        'Free plan',
        'Plan on this device for free. Premium adds cloud sync and background alerts.',
        btn('account', 'View Premium', 'lock'),
      );
    }
    function premiumDialog() {
      const info = account();
      const details = info.configured
        ? 'Sign in to check access. Where billing is available, new subscribers get 14 days free, then pay US$4.99 monthly until canceled.'
        : 'Connect a Dayfold project and sign in to check access. Your project administrator can grant Premium.';
      openDialog(
        'settings premium',
        'Dayfold Premium',
        `
        <div class="premium-art"><span>${icon('lock', 15)} Premium features</span></div>
        <ul class="benefits">
          <li>${icon('cloud', 22)}<div><h3>Sync across devices</h3><p>Pick up where you left off. Offline edits sync when you reconnect.</p></div></li>
          <li>${icon('bell', 22)}<div><h3>Background alerts</h3><p>Get reminders when Dayfold is closed on supported devices with Web Push enabled.</p></div></li>
        </ul>
        <p class="premium-info">${details}</p>
        <div class="footer">${btn('close', 'Stay free', '', 'link')}<span class="space"></span>${btn('connect', info.configured ? 'Sign in' : 'Connect a project', '', 'primary')}</div>`,
      );
    }
    function alertsCard() {
      const info = account();
      const native = globalThis.Notification?.permission;
      let copy =
        info.premium && info.pushEnabled && native === 'granted'
          ? 'Background alerts are on for this device.'
          : 'Reminders appear while Dayfold is open. Import a calendar file for alerts when the app is closed.';
      let actions = '';
      if (native === 'default') actions += btn('permit-alerts', 'Allow notifications', 'bell');
      else if (native === 'denied') copy += ' Notifications are blocked in browser settings.';
      else if (native === 'granted' && !info.pushEnabled) copy += ' Browser notifications are allowed.';
      if (info.active && info.canPush && (info.premium || info.pushEnabled))
        actions += btn(
          info.pushEnabled ? 'disable-push' : 'enable-push',
          info.pushEnabled ? 'Turn off background alerts' : 'Enable background alerts',
          'bell',
        );
      const count = DayCalendar.count(read());
      if (count) {
        actions += btn('calendar-export', 'Export calendar (' + count + ')', 'calendar');
        copy += ' Calendar exports include future alerts only and won’t update automatically.';
      } else copy += ' Set a date, time and reminder on a task to get started.';
      return area('Reminders', copy, actions);
    }
    function accountBody() {
      const info = account(),
        s = info.status;
      reviewedGuest = undefined;
      const controls = btn('sync-now', 'Sync now', 'repeat');
      const pending = s.hasPending ? btn('backup-pending', 'Save pending edits', 'download') : '';
      const close = btn('settings', 'Settings', 'back', 'link');
      let main = '';
      if (s.state === 'locked') {
        main = area(
          'Premium locked',
          'Review your plan or ask the project administrator for access. Cloud sync and background alerts are paused.' +
            (info.active
              ? ' Keep editing on this device. Export a local backup before signing out.'
              : ' Your local planner stays on this device.'),
          btn('check-premium', 'Check access', 'repeat', 'primary') +
            btn('cloud-export', 'Export cloud backup', 'download') +
            (info.active ? btn('export', 'Export local backup', 'download') : ''),
        );
      } else if (s.state === 'consent') {
        if (s.hasRemote)
          main = area(
            'Open your cloud planner?',
            `Your account has ${s.remoteCount} tasks. Your original local planner stays on this device. ${s.hasLocal ? 'This will replace the previous account copy on this device.' : ''}`,
            btn('use-remote', 'Open cloud planner', 'cloud', 'primary') + pending,
          );
        else {
          if (!s.hasLocal) reviewedGuest = read();
          const count = s.hasLocal ? s.localCount : DayCloud.personal(reviewedGuest).tasks.length;
          main = area(
            'Start syncing?',
            `Copy ${count} ${count === 1 ? 'task' : 'tasks'} to this account with projects, attachments, settings, templates, goals, habits and focus history. ${s.hasLocal ? 'This uses the previous copy for this account.' : 'Sample tasks stay local.'} Signing out restores your original local planner.`,
            btn('use-local', 'Start sync', 'upload', 'primary') + pending,
          );
        }
      } else if (s.state === 'conflict') {
        const items = s.conflicts
          .slice(0, 6)
          .map((item) => '<li>' + h(item.label) + '</li>')
          .join('');
        main = `<h3>Edits need a decision</h3><p>These items changed in two places. Choose which version to keep for them. Dayfold will combine the other changes.</p><ul>${items}${s.conflicts.length > 6 ? '<li>And ' + (s.conflicts.length - 6) + ' more</li>' : ''}</ul>
       <div class="actions">${btn('use-local', 'Keep this device')}${btn('use-remote', 'Keep cloud version')}${btn('backup-pending', 'Save local edits', 'download')}</div>`;
      } else {
        const detail =
          s.state === 'synced'
            ? 'Changes are saved on this device and in your account. ' +
              (info.live ? 'Live updates are connected.' : 'Dayfold checks for updates when you return to the app and every minute.')
            : s.message;
        main = area(label(info), h(detail || 'Connecting…'), s.state === 'syncing' ? '' : controls);
      }
      return `<section class="identity"><h3>${h(info.email)}</h3><p>${h(new URL(info.host).hostname)}</p></section>
       <section>${main}</section><section>${btn('membership', 'Plan & billing', 'lock')}</section>
       <div class="footer">${close}<span class="space"></span>${btn('signout', 'Sign out', '', 'secondary danger')}</div>`;
    }
    function accountDialog(setup = false) {
      const info = account();
      if (location.protocol === 'file:' || !globalThis.isSecureContext) {
        openDialog(
          'settings',
          'Sync across devices',
          area(
            'Open a secure connection',
            'Use the hosted Dayfold site or run the local server to sign in. Export a backup before moving an existing planner.',
            btn('settings', 'Settings', 'back'),
          ),
        );
      } else if (info.email) {
        openDialog('settings account', 'Account', '<div id="account-details">' + accountBody() + '</div>');
      } else if (!info.configured || setup) {
        openDialog(
          'settings account',
          'Set up sync',
          `
       <p>Connect an existing Dayfold database. Only enter public keys from a Supabase project you trust.</p>
       <p><a href="https://github.com/tejeshdevdas-py/dayfold/blob/main/supabase/README.md" target="_blank" rel="noopener noreferrer">Read the setup guide ↗</a></p>
       <form data-account-form="configure" autocomplete="off">
       <label>Project URL<input required type="url" name="url" placeholder="https://your-project.supabase.co" autocomplete="off"></label>
       <label>Publishable key<input required name="publishableKey" placeholder="sb_publishable_…" spellcheck="false" autocomplete="off"></label>
       <label>Public Web Push key (optional)<input name="vapidKey" placeholder="For background reminders" spellcheck="false" autocomplete="off"></label>
       <label class="inline-choice"><input type="checkbox" name="google"> Google sign-in is configured</label>
       <label class="inline-choice"><input type="checkbox" name="apple"> Apple sign-in is configured</label>
       ${!info.configured && info.hasDefault ? btn('disconnect', 'Use hosted Dayfold', '', 'link full') : ''}
       <div class="footer">${btn(info.configured ? 'connect' : 'settings', 'Back', 'back', 'link')}<span class="space"></span><button type="submit" class="primary">Continue</button></div></form>`,
          '[name=url]',
        );
      } else if (waitingEmail && info.managed && DayfoldConfig.teamOnly) {
        openDialog(
          'settings account',
          'Check your email',
          `<p>Open the Supabase link sent to <strong>${h(waitingEmail)}</strong> in this browser on this device.</p>
           <p>Your local tasks stay on this device until you choose to sync.</p>
           <div class="footer">${btn('start-over', 'Back', 'back', 'link')}<span class="space"></span>${btn('close', 'Done', '', 'primary')}</div>`,
        );
      } else if (waitingEmail) {
        openDialog(
          'settings account',
          'Check your email',
          `<p>Open the email link in this browser on this device. If the email contains a code, enter it below.</p>
         <form data-account-form="verify"><label>Code for ${h(waitingEmail)}<input name="otp" required inputmode="numeric" pattern="[0-9]{6,10}" autocomplete="one-time-code"></label>
         <div class="footer">${btn('start-over', 'Back', 'back', 'link')}<span class="space"></span><button type="submit" class="primary">Verify code</button></div></form>`,
          '[name=otp]',
        );
      } else {
        const switchProject = info.managed
          ? btn('personal-project', 'Use my own project', '', 'link')
          : btn('disconnect', info.hasDefault ? 'Use hosted Dayfold' : 'Change project', '', 'link');
        openDialog(
          'settings account',
          'Sign in to Dayfold',
          `<p>${
            info.managed && DayfoldConfig.teamOnly
              ? 'Hosted email sign-in is limited to the Dayfold project team. You can also connect your own Supabase project below.'
              : 'A new email creates a free account. Signing in does not start a subscription.'
          }</p>
       <p>Supabase project · ${h(new URL(info.host).hostname)}</p>
       <form data-account-form="login"><label>Email address<input name="email" type="email" required autocomplete="email" placeholder="name@example.com"></label>
       <button type="submit" class="primary full">Send sign-in email</button>
       ${info.managed && DayfoldConfig.teamOnly ? '' : btn('enter-code', 'I have a code', '', 'link full')}
       ${info.google ? btn('google-login', 'Continue with Google', '', 'secondary full') : ''}
       ${info.apple ? btn('apple-login', 'Continue with Apple', '', 'secondary full') : ''}
       </form><div class="footer">${btn('settings', 'Settings', 'back', 'link')}<span class="space"></span>${switchProject}</div>`,
          '[name=email]',
        );
      }
    }
    function update(info) {
      if (info.email) waitingEmail = '';
      const indicatorEl = document.getElementById('account-indicator');
      if (indicatorEl) indicatorEl.innerHTML = indicator();
      const accountEl = modal.querySelector('#account-card'),
        alerts = modal.querySelector('#alerts-card');
      if (accountEl) accountEl.innerHTML = accountCard();
      if (alerts) alerts.innerHTML = alertsCard();
      if (!modal.open || !modal.classList.contains('account')) return;
      const detail = modal.querySelector('#account-details');
      if (info.email) {
        if (!detail) accountDialog();
        else detail.innerHTML = accountBody();
      } else if (detail) accountDialog();
    }
    async function ensureSingle(fn) {
      if (working) return;
      working = true;
      modal.querySelector('.error')?.remove();
      const controls = modal.querySelectorAll('button:not([data-action=close])');
      for (const c of controls) c.disabled = true;
      try {
        await fn();
      } catch (e) {
        report(e);
      } finally {
        working = false;
        for (const c of controls) c.disabled = false;
      }
    }
    async function submit(form) {
      const data = new FormData(form);
      await ensureSingle(async () => {
        switch (form.dataset.accountForm) {
          case 'configure':
            if (
              cloud.configure({
                ...Object.fromEntries(data),
                google: data.has('google'),
                apple: data.has('apple'),
              })
            )
              accountDialog();
            break;
          case 'login': {
            const email = data.get('email').trim();
            await cloud.signIn(email);
            if (!account().email) {
              waitingEmail = email;
              if (form.isConnected) accountDialog();
            }
            break;
          }
          case 'verify':
            await cloud.signIn(waitingEmail, data.get('otp').trim());
            break;
        }
      });
    }
    async function action(el) {
      const name = el.dataset.action;
      if (name === 'account') {
        if (!account().email) return premiumDialog();
        accountDialog();
        return;
      }
      if (name === 'connect') {
        accountDialog();
        return;
      }
      if (name === 'start-over') {
        waitingEmail = '';
        accountDialog();
        return;
      }
      if (name === 'enter-code') {
        if (working || !el.form.reportValidity()) return;
        waitingEmail = el.form.elements.email.value.trim();
        accountDialog();
        return;
      }
      if (name === 'personal-project') {
        if (!working) accountDialog(true);
        return;
      }
      if (name === 'disconnect') {
        if (!working && cloud.resetProject()) accountDialog();
        return;
      }
      if (name === 'calendar-export') {
        const text = DayCalendar.ics(read());
        if (text) download(text, 'reminders');
        else throw new Error('No upcoming reminders to export.');
        return;
      }
      if (name === 'permit-alerts') {
        const permission = await Notification.requestPermission();
        update(account());
        if (permission !== 'granted')
          throw new Error('No notification permission. In-app reminders still work.');
        return;
      }
      await ensureSingle(async () => {
        switch (name) {
          case 'google-login':
          case 'apple-login':
            await cloud.signIn('', '', name === 'apple-login' ? 'apple' : 'google');
            break;
          case 'use-local':
          case 'use-remote': {
            if (
              account().status.state === 'conflict' &&
              !confirm('Apply your choice to every conflicting item?')
            )
              return;
            if (
              name === 'use-remote' &&
              account().status.hasLocal &&
              !confirm('Replace the local account copy with the cloud copy? Save pending edits first.')
            )
              return;
            await cloud.choose(name === 'use-local' ? 'local' : 'remote', reviewedGuest);
            break;
          }
          case 'backup-pending': {
            const state = await cloud.backup();
            if (state) download(JSON.stringify(state, null, 2), 'pending');
            else throw new Error('No pending edits found.');
            break;
          }
          case 'cloud-export': {
            const snapshot = await cloud.exportCloud();
            if (!snapshot) throw new Error('No planner has been saved to this account yet.');
            download(JSON.stringify(snapshot, null, 2), 'cloud');
            break;
          }
          case 'check-premium':
          case 'sync-now':
            await cloud.run();
            break;
          case 'enable-push':
            await cloud.subscribe();
            break;
          case 'disable-push':
            await cloud.unsubscribe();
            break;
          case 'signout': {
            const info = account();
            if (
              cloud.focusRunning() &&
              !confirm(
                'A timer is running. Pause it in Focus to save your time, or sign out and discard the current interval. Sign out now?',
              )
            )
              return;
            if (
              ((info.active && info.status.state !== 'synced') ||
                info.status.hasPending ||
                info.status.state === 'conflict') &&
              !confirm(
                'Some edits may not be synced. Export a backup before signing out. Remove the account copy from this browser?',
              )
            )
              return;
            const result = await cloud.signOut();
            closeDialog(true);
            notify(
              result?.kept
                ? 'Signed out. Recent edits remain on this device for your next sign-in.'
                : 'Signed out · Local planner restored',
            );
            break;
          }
        }
      });
    }
    return { indicator, accountCard, alertsCard, action, submit, update };
  }
  globalThis.DayPreferences = { create };
})();
