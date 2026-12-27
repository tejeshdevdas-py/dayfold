'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');
const source = readFileSync(require.resolve('../language.js'), 'utf8');

function setup(code, blocked = false) {
  const data = new Map([['dayfold.language', code]]);
  const env = {
    localStorage: {
      getItem(key) {
        if (blocked) throw Error('disabled');
        return data.get(key);
      },
      setItem(key, value) {
        if (blocked) throw Error('disabled');
        data.set(key, value);
      },
    },
  };
  runInNewContext(source, env);
  return { data, L: env.DayLanguage };
}

test('English is the default and invalid preferences cannot select a language', () => {
  const { L } = setup('constructor');
  assert.equal(L.locale(), 'en-US');
  assert.equal(L.t('Today'), 'Today');
  assert.equal(L.time('00:15'), '12:15 AM');
  assert.throws(() => L.set('__proto__'));
  assert.equal(L.current(), 'en');
});
test('language changes are local and optional, including when storage is disabled', () => {
  const { L, data } = setup('es');
  assert.equal(L.t('Today'), 'Hoy');
  assert.equal(L.time('17:45'), '17:45');
  assert.equal(L.t('{n} tasks', { n: 2 }), '2 tareas');
  L.set('hi');
  assert.equal(L.t('Settings'), 'सेटिंग्स');
  assert.equal(L.locale(), 'hi-IN');
  assert.equal(L.time('17:45'), '5:45 अपराह्न');
  assert.deepEqual([...data], [['dayfold.language', 'hi']]);
  const privateMode = setup('es', true).L;
  assert.equal(privateMode.current(), 'en');
  privateMode.set('es');
  assert.equal(privateMode.current(), 'es');
});
test('interpolation leaves user content and unmatched phrases literal', () => {
  const { L } = setup('es');
  const title = 'Today $& </span> {title}';
  assert.equal(L.t('Actions for {title}', { title }), 'Acciones para ' + title);
  assert.equal(L.t(title), title);
  assert.equal(L.t('constructor'), 'constructor');
  assert.equal(L.t('Task title'), 'Título de la tarea');
});
