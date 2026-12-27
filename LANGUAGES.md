# Interface languages

Open **Settings → Language on this device** and choose English, Español or हिन्दी. The choice applies immediately and stays in this browser profile. It does not travel with a planner backup or cloud account.

The translated interface includes navigation, common actions, task and project editors, settings, accessible control names and localized dates. Some advanced tools, service-specific messages, background notification buttons and error messages still use English. The browser controls its own date picker and permission prompts. Quick capture recognizes English scheduling phrases in all three languages.

Task titles, notes, tags, projects, imported content and sample data stay in their original language.

## Contributing

[language.js](language.js) contains the language names, locales and translation table. Keep the same placeholder names in each language. Use the English source label as the lookup key. Pass variable text separately, for example `DayLanguage.t('Actions for {title}', { title })`. Write the result as text or escape it with the app’s HTML helper. Do not translate planner data or form values.

Run `node --test tests/language.test.cjs` to check the language logic. Run `node tests/language-browser.cjs` after installing Playwright browsers to check the selector, mobile layout and preservation of user content.
