// The first-run planner is entirely fictional. Sample data is removable in Settings.
globalThis.examplePlanner = function examplePlanner(date) {
  const { task, addDays } = DayModel;
  const projects = [
    ['studio', 'Design Studio', '#8365e8'],
    ['personal', 'Personal', '#21ac8f'],
    ['travel', 'Japan Trip', '#f19840'],
    ['home', 'Home', '#e36990'],
  ].map(([id, name, color]) => ({ id, name, color, sample: true }));
  const yesterday = addDays(date, -1);
  const items = (names, done = 0) => names.map((text, i) => ({ text, done: i < done }));
  function entry(title, projectId, fields = {}) {
    return task({ title, projectId, when: date, sample: true, ...fields });
  }
  const tasks = [
    entry('Review homepage wireframes', 'studio', {
      stage: 'doing',
      estimate: 45,
      notes: 'Compare both layouts on mobile. Check the navigation, hero and sign-up form.',
      tags: ['Focus'],
      checklist: items(['Check mobile layout', 'Walk through sign-up flow', 'Send feedback to Mira'], 1),
    }),
    entry('Book train tickets to Kyoto', 'travel', {
      stage: 'waiting',
      estimate: 15,
      tags: ['Errands'],
      deadline: date,
      notes: 'Compare departure times from Tokyo Station for the morning train.',
    }),
    entry('Team design sync', 'studio', {
      estimate: 30,
      time: '14:00',
      notes: 'Share the latest type and color studies. Agree on the next review date.',
    }),
    entry('Pick up dry cleaning', 'personal', { tags: ['Errands'] }),
    entry('Water the plants', 'home', { evening: true, repeat: 'weekly' }),
    entry('Read a chapter of Dune', 'personal', { evening: true, tags: ['Focus'] }),
    entry('Morning walk', 'personal', { completed: date }),
    entry('Send the weekly update', 'studio', { completed: date }),
    entry('Find a new coffee grinder', '', { when: 'inbox' }),
    entry('Look up pottery classes', '', { when: 'inbox' }),
    entry('Return library books', '', { when: 'inbox', tags: ['Errands'] }),
    entry('Prepare a moodboard', 'studio', {
      time: '10:00',
      estimate: 60,
      when: addDays(date, 1),
      tags: ['Focus'],
      checklist: items(['Color palette', 'Typography', 'Photography']),
    }),
    entry('Choose a hotel in Osaka', 'travel', { when: addDays(date, 1) }),
    entry('Restock the pantry', 'home', {
      when: addDays(date, 2),
      checklist: items(['Coffee', 'Pasta', 'Olive oil', 'Oats'], 1),
    }),
    entry('Lunch with Alex', 'personal', { when: addDays(date, 4), time: '12:30' }),
    entry('Share brand guidelines', 'studio', { when: addDays(date, 6), deadline: addDays(date, 9) }),
    entry('Organize travel documents', 'travel', { when: 'anytime' }),
    entry('Frame the hallway prints', 'home', { when: 'anytime' }),
    entry('Try a ceramics workshop', 'personal', { when: 'someday' }),
    entry('Build a reading nook', 'home', { when: 'someday' }),
    entry('Collect inspiration for the new site', 'studio', { when: yesterday, completed: yesterday }),
    entry('Check passport dates', 'travel', { when: yesterday, completed: yesterday }),
    entry('Order new kitchen shelves', 'home', { when: yesterday, completed: yesterday }),
  ];
  return { version: 1, settings: {}, projects, tasks };
};
