// Drawn on a 24-point grid. Colors on the primary views identify their purpose.
(() => {
  const paths = {
    bolt: 'M14 2 4 14h7l-1 8 10-13h-7z',
    commands: 'M6 9h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3Z',
    spark: 'm10 4 2.2 6.8L19 13l-6.8 2.2L10 22l-2.2-6.8L1 13l6.8-2.2zM19 2v6m-3-3h6',
    board: 'M3 4h5v15H3zM10 4h5v9h-5zM17 4h4v12h-4z',
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    chart: 'M4 20V10m6 10V4m6 16v-7m5 7H2',
    target: 'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-4 0v4h4',
    timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM10 2h4m-2 0v4m0 8 3-3m3-4 2-2',
    clip: 'M9 13.5 16 6.5a3 3 0 0 1 4.2 4.2l-9.5 9.5a5 5 0 0 1-7-7L14 3',
    chain: 'M10 14l4-4M7 10l-2 2a5 5 0 0 0 7 7l2-2M10 7l2-2a5 5 0 0 1 7 7l-2 2',
    lock: 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm1 0V7a5 5 0 0 1 10 0v3m-5 4v3',
    bell: 'M5 10a7 7 0 1 1 14 0v3l2 4H3l2-4v-3ZM9.8 20a2.5 2.5 0 0 0 4.4 0M12 2v1',
    cloud: 'M6 19a5 5 0 0 1-1-9.9 7 7 0 0 1 13.7-1A5.6 5.6 0 0 1 18 19Z',
    plus: 'M5 12h14M12 5v14',
    close: 'M6 6l12 12M6 18 18 6',
    back: 'M14.75 5.5 8.25 12l6.5 6.5',
    forward: 'M9 5.5l6.5 6.5L9 18.5',
    down: 'm5.5 9 6.5 6 6.5-6',
    panel: 'M5 3.8h14a2 2 0 0 1 2 2v12.4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5.8a2 2 0 0 1 2-2ZM9 4v16',
    menu: 'M3 5.5h18M3 12h18M3 18.5h18',
    check: 'm4.5 12 5 5L20 6.5',
    search: 'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 0 1 15 0Zm-2.2 5.3L21 21',
    inbox:
      'M2.5 13 6 5a2 2 0 0 1 2-1h8a2 2 0 0 1 2 1l3.5 8v5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2ZM3 13h5a4 4 0 0 0 8 0h5',
    sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1.5v2.2M12 20.3v2.2M1.5 12h2.2M20.3 12h2.2M4.6 4.6l1.5 1.5m11.8 11.8 1.5 1.5M4.6 19.4l1.5-1.5M17.9 6.1l1.5-1.5',
    moon: 'M20.7 14.3A9 9 0 0 1 9.6 3.2a9 9 0 1 0 11.1 11.1Z',
    calendar:
      'M5.5 5h13A2.5 2.5 0 0 1 21 7.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-11A2.5 2.5 0 0 1 5.5 5ZM8 3v4m8-4v4M3 10h18',
    anytime: 'm2 8 10-5 10 5-10 5ZM2.5 12 12 17l9.5-5m-19 4 9.5 5 9.5-5',
    someday: 'M3 5h18v5H3zM4.5 10v8a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-8M10 14h4',
    logbook: 'M5 18V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0 0 4h12M18 18v2M9 10l2 2 4-4',
    trash: 'M3 6h18m-16 0 1.3 13a2 2 0 0 0 2 2h7.4a2 2 0 0 0 2-2L19 6M9 6V3h6v3m-5 4v7m4-7v7',
    tag: 'M4 3h7a3 3 0 0 1 2.1.9l8 8a2 2 0 0 1 0 2.8l-6.4 6.4a2 2 0 0 1-2.8 0l-8-8A3 3 0 0 1 3 11V4a1 1 0 0 1 1-1ZM9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
    hash: 'M9 3 6 21M18 3l-3 18M4 9h17M3 15h17',
    gear: 'm10 2 4 0 .7 2.3 2 .9 2.2-1.1 2.7 3-1.2 2 .8 2.1 1.3.8-.5 3.5-2.1.4-1.6 2 .1 2.3-3.1 1.7L13.5 20h-3l-1.8 1.9-3.1-1.7.1-2.3-1.6-2-2.1-.4-.5-3.5 1.3-.8.8-2.1-1.2-2 2.7-3 2.2 1.1 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9.1 9a3 3 0 1 1 4.5 2.6C12.4 12.3 12 13 12 14m0 3v.1',
    clock: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 6.5V12l3.5 2.2',
    note: 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9l-7 7H6a2 2 0 0 1-2-2ZM13 21v-5a2 2 0 0 1 2-2h5M8 8h8m-8 4h3',
    flag: 'M5 21V4q4-3 8 0t7 0v10q-3 3-7 0t-8 0',
    repeat: 'm16 2 4 4-4 4m4-4H8a5 5 0 0 0-5 5m5 11-4-4 4-4m-4 4h12a5 5 0 0 0 5-5',
    list: 'm3 6 1.5 1.5 3-3M11 6h10M3 12l1.5 1.5 3-3M11 12h10M3 18l1.5 1.5 3-3M11 18h10',
    sliders:
      'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
    undo: 'm8 4-6 6 6 6m-6-6h12a7 7 0 0 1 7 7v2',
    duplicate:
      'M9 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2ZM15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2',
    edit: 'm4 15 12-12a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1ZM14 5l5 5',
    download: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
    upload: 'M4 16v4h16v-4M12 15V3m-5 5 5-5 5 5',
    done: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6',
    project: 'M5 5h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
    up: 'M12 20V4m-7 7 7-7 7 7',
    below: 'M12 4v16m-7-7 7 7 7-7',
    clear: 'M5 12h14',
  };
  const fills = {
    more: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
    grip: '<path stroke="currentColor" stroke-linecap="round" stroke-width="3" d="M8 5h0m0 7h0m0 7h0M16 5h0m0 7h0m0 7h0"/>',
    today:
      '<circle cx="12" cy="12" r="5.6"/><path stroke="currentColor" stroke-width="2.3" stroke-linecap="round" d="M12 1.4V3m0 18v1.6M1.4 12H3m18 0h1.6M4.5 4.5l1.2 1.2m12.6 12.6 1.2 1.2m0-15-1.2 1.2M5.7 18.3l-1.2 1.2"/>',
    upcoming:
      '<rect x="2.2" y="3.3" width="19.6" height="18.2" rx="4"/><path stroke="white" stroke-width="1.7" stroke-linecap="round" d="M6.4 9.2h11.2M7 13h1m3 0h1m3 0h1M7 17h1m3 0h1"/>',
    tray: '<path d="M6 3h12q1.6 0 2 1.7l2.4 8.1v5.5q0 2.5-2.5 2.5H4.1q-2.5 0-2.5-2.5v-5.5L4 4.7Q4.4 3 6 3Z"/><path fill="white" d="M6.5 6h11l1.7 6H16a4 4 0 0 1-8 0H4.8Z"/>',
    layers:
      '<path d="M1 7 12 1.7 23 7l-11 5.3ZM1 12l2.8-1.4 8.2 4 8.2-4L23 12l-11 5.3Zm0 5 2.8-1.4 8.2 4 8.2-4L23 17l-11 5.3Z"/>',
    box: '<rect x="1" y="3" width="22" height="5.5" rx="1.7"/><path fill-rule="evenodd" d="M3 10h18v8.4a2.6 2.6 0 0 1-2.6 2.6H5.6A2.6 2.6 0 0 1 3 18.4Zm6 2.3a1 1 0 0 0 0 2h6a1 1 0 1 0 0-2Z"/>',
    book: '<path d="M7.5 2H19q1.5 0 1.5 1.5V17H8a1.5 1.5 0 1 0 0 3h12.5v2h-13A4.5 4.5 0 0 1 3 17.5v-11A4.5 4.5 0 0 1 7.5 2Z"/><path d="m8 9.6 2.5 2.5L16 6.6" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  };
  globalThis.icon = (name, size = 18) => {
    const shape =
      fills[name] ||
      '<path fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" d="' +
        paths[name] +
        '"/>';
    return (
      '<svg class="icon" aria-hidden="true" width="' +
      size +
      '" height="' +
      size +
      '" viewBox="0 0 24 24" fill="currentColor">' +
      shape +
      '</svg>'
    );
  };
})();
