// Dedicated callback. Keep codes out of requests, app routing and history.
(() => {
  'use strict';
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const state = params.get('state');
  if (!/^[\w-]{43}$/.test(state || '') || self !== top) return;
  const status = document.querySelector('p');
  function finish(data) {
    const message = { type: 'dayfold-calendar', state, ...data };
    if (window.opener) window.opener.postMessage(message, location.origin);
    else if (globalThis.BroadcastChannel) {
      const channel = new BroadcastChannel('dayfold-calendar-' + state);
      channel.postMessage(message);
      channel.close();
    }
    status.textContent = 'Return to Dayfold. You can close this window.';
    window.close();
  }
  const client = params.get('google');
  if (!client) return finish({ code: params.get('code') });
  if (!/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client)) return;
  const button = document.querySelector('button');
  const script = document.createElement('script');
  status.textContent = 'Opening Google Calendar permissions…';
  script.src = 'https://accounts.google.com/gsi/client';
  script.onerror = () => finish({});
  script.onload = () => {
    const scopes = ['calendar.events.owned', 'calendar.calendars.readonly'].map(
      (name) => 'https://www.googleapis.com/auth/' + name,
    );
    const oauth = google.accounts.oauth2;
    const request = oauth.initTokenClient({
      client_id: client,
      scope: scopes.join(' '),
      include_granted_scopes: false,
      prompt: 'select_account',
      callback: (result) =>
        finish(
          result.access_token && oauth.hasGrantedAllScopes(result, ...scopes)
            ? { token: result.access_token, expires: result.expires_in }
            : {},
        ),
      error_callback: () => finish({}),
    });
    status.textContent = 'Choose a calendar account. Dayfold will ask before adding or changing any events.';
    button.hidden = false;
    button.addEventListener('click', () => request.requestAccessToken());
  };
  document.head.append(script);
})();
