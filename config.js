// Public deployment settings. Leaving these empty keeps Dayfold local by default.
// Never put a database password, secret API key or private VAPID key in this file.
globalThis.DayfoldConfig = Object.freeze({
  url: '',
  publishableKey: '',
  vapidKey: '',
  google: false,
});
