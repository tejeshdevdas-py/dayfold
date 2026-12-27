// Membership and operator metrics are fetched on demand. No payment or
// account information is written into a planner, a backup or local settings.
(() => {
  'use strict';
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const deadlines = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'long' });
  const counts = new Intl.NumberFormat();
  const date = (value) => dates.format(new Date(value));
  const states = {
    trialing: 'Free trial',
    active: 'Monthly subscription',
    incomplete: 'Payment pending',
    past_due: 'Payment overdue',
    unpaid: 'Payment required',
    paused: 'Subscription paused',
    canceled: 'Subscription canceled',
    incomplete_expired: 'Checkout expired',
  };
  function create(ctx) {
    const { modal, h, button, openDialog } = ctx;
    let active, deadlineTimer;
    modal.addEventListener('close', () => {
      if (!modal.open) clearTimeout(deadlineTimer);
    });
    const btn = (action, text, primary = false) =>
      button(action, text, '', primary ? 'primary' : 'secondary');
    const container = () => modal.querySelector('#mb-content');
    function current(token) {
      const info = ctx.cloud.current();
      return (
        active === token &&
        token.node.isConnected &&
        container() === token.node &&
        info.userId === token.id &&
        info.host === token.host
      );
    }
    function begin(title) {
      clearTimeout(deadlineTimer);
      const { userId: id, host } = ctx.cloud.current();
      openDialog(
        'settings mb-panel',
        title,
        '<div id="mb-content" aria-live="polite"><p>Checking access…</p></div>',
      );
      return (active = { node: container(), id, host });
    }
    function plan(info, billing) {
      const paid = info.premium;
      const processing = info.status === 'processing';
      const subscription = ['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused'].includes(
        info.status,
      );
      const trial = info.trialUsed === false;
      const actions = [];
      const lines = [];
      let notice = '';
      if (processing) {
        const deadline = Date.parse(info.until);
        let detail = 'Subscription access is paused until Stripe confirms payment.';
        if (Number.isFinite(deadline)) {
          const when = deadlines.format(deadline);
          detail = deadline <= Date.now()
            ? 'The confirmation window expired on ' + when + '. ' + detail
            : 'If Stripe has not confirmed your automatic renewal by ' + when + ', access through your subscription will pause.';
        }
        if (info.manual) detail += ' Your administrator’s Premium grant is separate.';
        notice = '<p class="mb-warning"><strong>Payment processing</strong><br>' + h(detail) + '</p>';
      }
      if (billing.changed) lines.push('Your plan changed. Review the updated details before continuing.');
      if (info.manual)
        lines.push(
          info.manualUntil
            ? 'Your project administrator granted access until ' + date(info.manualUntil) + '.'
            : 'Your project administrator granted ongoing access.',
        );
      if (states[info.status]) {
        let line = states[info.status];
        if (info.until) {
          const expired = Date.parse(info.until) <= Date.now();
          line += expired ? ' · Last period ended ' : info.ending ? ' · Ends ' : ' · Renews ';
          line += date(info.until);
        }
        lines.push(line + '.');
      }
      if (subscription && !info.ending) lines.push('US$4.99 per month. Cancel anytime in the Stripe portal.');
      if (!paid && !subscription && !processing) {
        if (billing.pending) {
          lines.push('Checking checkout availability…');
        } else if (billing.enabled) {
          lines.push(
            trial
              ? 'Your first 14 days are free. Stripe collects a payment method and charges US$4.99 per month after the trial unless you cancel.'
              : 'Subscribe for US$4.99 per month. Your subscription renews monthly until canceled.',
          );
          actions.push(btn('mb-checkout', trial ? 'Review free trial' : 'Review subscription', true));
        } else {
          lines.push('Online checkout is unavailable for this project. Ask the administrator about access.');
        }
      }
      if (info.customer && !billing.pending) {
        if (billing.portal || billing.enabled) {
          lines.push('Manage payments, download invoices or cancel your subscription in Stripe.');
          actions.push(btn('mb-portal', 'Open Stripe portal'));
        } else {
          lines.push(
            'The billing portal is unavailable. Contact the project administrator to manage payments.',
          );
        }
      }
      const account = ctx.cloud.current();
      return `<section class="mb-plan"><h3>${paid ? 'Dayfold Premium' : 'Free plan'}</h3>
        <p>${h(account.email)} · ${h(new URL(account.host).hostname)}</p>
        ${notice}
        ${lines.map((line) => '<p>' + h(line) + '</p>').join('')}
        <div class="actions">${actions.join('')}</div></section>
        <section><h3>Cloud sync & background alerts</h3>
        <p>${processing
          ? 'Refresh access to check for payment confirmation. You don’t need to subscribe again.'
          : 'After subscribing, refresh access and choose a planner to sync. Signing up leaves your local tasks on this device.'}</p>
        <div class="actions">${btn('account', 'Account')}${btn('mb-refresh', 'Refresh access')}
        ${info.owner ? btn('mb-admin', 'Owner dashboard') : ''}</div></section>`;
    }
    async function open(refreshFailed = false, changed = false) {
      const token = begin('Plan & billing');
      if (!token.id) {
        token.node.innerHTML = `<h3>Free on this device</h3>
          <p>Premium adds cloud sync and background alerts. Where checkout is available, first-time subscribers get a 14-day trial, then pay US$4.99 monthly until canceled.</p>
          <p>Sign in to check access and availability. Signing in does not start a subscription.</p>
          ${btn('connect', ctx.cloud.current().configured ? 'Sign in' : 'Connect a project', true)}`;
        return;
      }
      try {
        const account = ctx.cloud.current();
        if (account.legacy) {
          token.node.innerHTML = '<section><h3>' + (account.premium ? 'Dayfold Premium' : 'Free plan') + '</h3>' +
            '<p>This project uses administrator-managed access. Subscription billing is unavailable.</p>' +
            '<div class="actions">' + btn('account','Account') + btn('mb-refresh','Refresh access') + '</div></section>';
          return;
        }
        const info = await ctx.rpc('dayfold_membership', {});
        if (!current(token)) return;
        token.customer = !!info.customer;
        token.expectedTrial = info.trialUsed === false;
        // Recheck the server's entitlement when the confirmation window closes.
        if (info.status === 'processing') {
          const remaining = Date.parse(info.until) - Date.now();
          if (remaining > 0 && remaining < 2147483647) {
            deadlineTimer = setTimeout(() => {
              if (current(token) && !token.working) open();
            }, remaining);
          }
        }
        if (!account.billing) {
          token.node.innerHTML = plan(info, {});
          return;
        }
        token.node.innerHTML = plan(info, { pending: true });
        const billing = await ctx.cloud.invoke('dayfold-billing', { action: 'status' }).catch(() => ({}));
        if (current(token)) {
          token.node.innerHTML = plan(info, { ...billing, changed });
          if (refreshFailed === true) {
            ctx.report(new Error('Could not confirm your latest Stripe status. Showing the last saved access.'));
          }
        }
      } catch {
        if (current(token))
          token.node.innerHTML = `<p>Membership details are unavailable. Check your connection or ask the project administrator to install the membership update.</p>
          <div class="actions">${btn('account', 'Account')}${btn('mb-refresh', 'Try again')}</div>`;
      }
    }
    function grid(entries) {
      return (
        '<dl class="mb-grid">' +
        entries
          .map(([label, count]) => '<div><dt>' + label + '</dt><dd>' + counts.format(count) + '</dd></div>')
          .join('') +
        '</dl>'
      );
    }
    async function admin() {
      const token = begin('Owner dashboard');
      try {
        const data = await ctx.rpc('dayfold_admin', {});
        if (!current(token)) return;
        const { recent } = data;
        token.node.innerHTML = `<section><h3>Project usage</h3>
          ${grid([
            ['Accounts', data.accounts],
            ['Premium', data.premium],
            ['Trials', data.trials],
            ['Subscribers', data.subscribers],
            ...(Number.isSafeInteger(data.processing) ? [['Processing renewals', data.processing]] : []),
            ['Cloud planners', data.planners],
            ['Saved revisions', data.writes],
          ])}
          <p>Premium includes manual grants${data.processing ? ' and temporary renewal access' : ''}. Each account is counted once.</p></section>
          <section><h3>Reminder delivery</h3><p>${counts.format(data.devices)} devices · ${counts.format(data.queued)} queued · ${counts.format(data.delayed)} delayed</p>
          ${data.delayed ? '<p class="mb-warning">Some reminders are over two minutes late. Check Cron, worker status and access grants.</p>' : ''}
          ${grid([
            ['Sent', recent.sent],
            ['Retries', recent.retried],
            ['Expired devices', recent.expired],
            ['Discarded', recent.discarded],
          ])}
          <p>Today and the previous six UTC days. Sent counts provider acceptance. Device delivery may vary.</p></section>
          <div class="actions">${btn('membership', 'Plan & billing')}${btn('mb-admin', 'Refresh')}</div>`;
      } catch {
        if (current(token))
          token.node.innerHTML =
            '<p>Owner dashboard unavailable. Check access and connection.</p>' + btn('membership', 'Back');
      }
    }
    async function action(el) {
      const name = el.dataset.action;
      const token = active;
      if (!token || !current(token) || !token.node.contains(el)) return;
      if (name === 'mb-admin') return admin();
      if (name === 'mb-refresh') {
        if (token.working) return;
        token.working = true;
        el.disabled = true;
        let failed = false;
        if (token.customer && ctx.cloud.current().billing) {
          const result = await ctx.cloud.invoke('dayfold-billing', { action: 'refresh' }).catch(() => null);
          if (!current(token)) return;
          failed = !result?.refreshed;
        }
        await ctx.cloud.run();
        if (current(token)) return open(failed);
        return;
      }
      if (!['mb-checkout', 'mb-portal'].includes(name) || token.working) return;
      token.working = true;
      el.disabled = true;
      const portal = name === 'mb-portal';
      try {
        const request = portal ? { action: 'portal' } : { action: 'checkout', expectedTrial: token.expectedTrial };
        const { url } = await ctx.cloud.invoke('dayfold-billing', request);
        if (!current(token)) return;
        const target = new URL(url);
        const expected = portal ? 'https://billing.stripe.com' : 'https://checkout.stripe.com';
        if (target.origin !== expected || target.username || target.password) throw new Error();
        location.assign(target.href);
      } catch (error) {
        if (!current(token)) return;
        if (!portal && error?.status === 409) return open(false, true);
        const message = !portal && error?.status === 422
          ? 'An earlier checkout has different terms. Try again after the earlier checkout expires.'
          : 'Could not open Stripe. Refresh your plan and try again.';
        ctx.report(new Error(message));
      } finally {
        el.disabled = false;
        token.working = false;
      }
    }
    return {
      open,
      action,
      reset: () => {
        clearTimeout(deadlineTimer);
        active = null;
      },
    };
  }
  globalThis.DayMembership = { create };
})();
