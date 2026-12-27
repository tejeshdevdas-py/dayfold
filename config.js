// Public browser settings only. Forks and local copies stay independent.
// The deployment tool replaces this file when you set up your own project.
globalThis.DayfoldConfig = Object.freeze(
  /^https:\/\/tejeshdevdas-py\.github\.io\/dayfold\/(?:index\.html)?$/.test(
    location.origin + location.pathname,
  )
    ? {
        url: 'https://sbvesugznhwsojrrtktw.supabase.co',
        publishableKey: 'sb_publishable_UyOaYH8LRKsGu4Rt5YRdIA_yV7Wp-Ou',
        vapidKey: 'BIHxMjg7byf1OFs84fuc_s7PPBiDpRlQd0yARV7CYEOdpesoqyAnL3nkE4rAhN7b_5kNi35vNeMiR_X9gPXOZkQ',
        google: false,
        apple: false,
        realtime: true,
        detectUpgrade: true,
        billing: false,
        teamOnly: true,
      }
    : {},
);
