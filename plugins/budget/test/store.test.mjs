/**
 * The dashboard's data layer, run against an in-memory database with the artifact db's API:
 * doc/collection, get/set/delete/acquire and onSnapshot.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { PLUGIN } from './helpers.mjs';

const createStore = new Function(
  `${readFileSync(join(PLUGIN, 'dashboard', 'store.js'), 'utf8')}\nreturn createStore;`
)();

const frozen = (v) => Object.freeze(JSON.parse(JSON.stringify(v)));
const tick = () => new Promise((r) => setTimeout(r, 0));

/** An in-memory db. `fail` maps a path to an error code its next write throws. */
function fakeDb({ docs = {}, fromCache = false } = {}) {
  const store = new Map(Object.entries(docs));
  const docListeners = new Map();
  const colListeners = new Map();
  const leases = new Map();
  const fail = new Map();
  const log = [];
  let running = 0;
  let maxRunning = 0;

  const snap = (path) => ({
    id: path.split('/').at(-1),
    exists: store.has(path),
    data: () => (store.has(path) ? frozen(store.get(path)) : undefined),
    metadata: { fromCache },
  });
  const collectionOf = (path) => path.split('/').slice(0, -1).join('/');
  const notify = (path) => {
    for (const fn of docListeners.get(path) ?? []) fn(snap(path));
    const col = collectionOf(path);
    for (const fn of colListeners.get(col) ?? []) fn(colSnap(col));
  };
  const colSnap = (col) => ({
    docs: [...store.keys()].filter((p) => collectionOf(p) === col).map(snap),
    metadata: { fromCache },
  });
  const guarded = async (path, verb, fn) => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    await tick();
    running--;
    log.push(`${verb} ${path}`);
    if (fail.has(path)) {
      const code = fail.get(path);
      fail.delete(path);
      throw Object.assign(new Error(code), { code });
    }
    fn();
    notify(path);
  };

  return {
    store,
    fail,
    log,
    leases,
    maxRunning: () => maxRunning,
    doc: (path) => ({
      id: path.split('/').at(-1),
      path,
      get: async () => snap(path),
      set: (v) => guarded(path, 'set', () => store.set(path, JSON.parse(JSON.stringify(v)))),
      delete: () => guarded(path, 'delete', () => store.delete(path)),
      acquire: async ({ holder }) => {
        if (leases.has(path) && leases.get(path) !== holder) return { acquired: false };
        leases.set(path, holder);
        if (!store.has(path)) store.set(path, {});
        return { acquired: true, holder };
      },
      onSnapshot: (next) => {
        const list = docListeners.get(path) ?? [];
        list.push(next);
        docListeners.set(path, list);
        queueMicrotask(() => next(snap(path)));
        return () => list.splice(list.indexOf(next), 1);
      },
    }),
    collection: (path) => ({
      onSnapshot: (next) => {
        const list = colListeners.get(path) ?? [];
        list.push(next);
        colListeners.set(path, list);
        queueMicrotask(() => next(colSnap(path)));
        return () => list.splice(list.indexOf(next), 1);
      },
    }),
  };
}

const version = (number) => ({
  number,
  name: `Budget v${number}`,
  date: '2026-12-01',
  assumptions: {},
  initiatives: [],
});

describe('store: reading', () => {
  it('is ready and empty once the store answers with no model', async () => {
    const store = createStore(fakeDb());
    assert.equal(store.ready(), false);
    await tick();
    assert.equal(store.ready(), true);
    assert.equal(store.empty(), true);
  });

  it('is not empty from a cached answer alone', async () => {
    const store = createStore(fakeDb({ fromCache: true }));
    await tick();
    assert.equal(store.ready(), false);
    assert.equal(store.empty(), false);
  });

  it('keeps only versions with a number, in order, and gives initiatives their ids', async () => {
    const db = fakeDb({
      docs: {
        'model/structure': { period: {} },
        'versions/v2': version(2),
        'versions/v1': version(1),
        'versions/v3': {},
        'initiatives/onboarding': { name: 'Onboarding' },
      },
    });
    const store = createStore(db);
    await tick();
    assert.equal(store.empty(), false);
    assert.deepEqual(
      store.data.versions.map((v) => v.number),
      [1, 2]
    );
    assert.equal(store.data.initiatives[0].id, 'onboarding');
  });

  it('folds hand-entered costs into the engine’s actuals', async () => {
    const db = fakeDb({
      docs: {
        'actuals/2026-07': { closed: true, global: { mrr_end: 10 } },
        'costs/2026-07': { agency: 500 },
        'costs/2026-08': { tools: 80 },
      },
    });
    const store = createStore(db);
    await tick();
    const out = store.actualsForEngine();
    assert.deepEqual(out['2026-07'], {
      closed: true,
      global: { mrr_end: 10 },
      costs: { agency: 500 },
    });
    assert.deepEqual(out['2026-08'], { closed: false, costs: { tools: 80 } });
  });

  it('reports a source that fails', async () => {
    const db = fakeDb();
    const errors = [];
    const original = db.doc;
    db.doc = (path) => {
      const ref = original(path);
      if (path === 'model/structure')
        ref.onSnapshot = (_next, error) => {
          queueMicrotask(() => error({ code: 'not_granted', message: 'no' }));
          return () => {};
        };
      return ref;
    };
    const store = createStore(db, { onError: (e) => errors.push(e) });
    await tick();
    assert.equal(store.ready(), true);
    assert.deepEqual(errors, [{ source: 'structure', code: 'not_granted', message: 'no' }]);
  });
});

describe('store: writing', () => {
  it('writes one document at a time, in order', async () => {
    const db = fakeDb();
    const store = createStore(db);
    await tick();
    await Promise.all([
      store.saveDraft({ a: 1 }, 1),
      store.saveDraft({ a: 2 }, 1),
      store.saveDraft({ a: 3 }, 1),
    ]);
    assert.equal(db.maxRunning(), 1);
    assert.deepEqual(db.store.get('drafts/main'), { base: 1, assumptions: { a: 3 } });
  });

  it('keeps costs out of actuals/<month> and in costs/<month>', async () => {
    const db = fakeDb();
    const store = createStore(db);
    await store.saveActuals('2026-07', { closed: true, costs: { agency: 1 } });
    await store.saveCosts('2026-07', { agency: 1 });
    assert.deepEqual(db.store.get('actuals/2026-07'), { closed: true });
    assert.deepEqual(db.store.get('costs/2026-07'), { agency: 1 });
  });

  it('refuses a malformed id or month without writing', async () => {
    const db = fakeDb();
    const store = createStore(db);
    assert.equal(await store.saveInitiative({ id: '../model/structure' }), false);
    assert.equal(await store.saveScenario('Bad Id', {}), false);
    assert.equal(await store.saveActuals('2026-13', {}), false);
    assert.equal(await store.saveCosts('july', {}), false);
    assert.deepEqual(db.log, []);
  });

  it('retries once when the store is unavailable', async () => {
    const db = fakeDb();
    const store = createStore(db);
    db.fail.set('initiatives/push', 'unavailable');
    assert.equal(await store.saveInitiative({ id: 'push', name: 'Push' }), true);
    assert.deepEqual(db.log, ['set initiatives/push', 'set initiatives/push']);
  });

  it('turns read-only when a write is refused, and writes nothing after', async () => {
    const db = fakeDb();
    const errors = [];
    const store = createStore(db, { onError: (e) => errors.push(e) });
    db.fail.set('drafts/main', 'invalid_argument');
    assert.equal(await store.saveDraft({}, 1), false);
    assert.equal(store.readOnly(), true);
    assert.equal(errors[0].code, 'invalid_argument');
    assert.equal(await store.saveCosts('2026-07', { agency: 1 }), false);
    assert.deepEqual(db.log, ['set drafts/main']);
  });
});

describe('store: locking a version', () => {
  it('writes a free number', async () => {
    const db = fakeDb();
    const store = createStore(db);
    assert.deepEqual(await store.lockVersion(version(1)), { ok: true, number: 1 });
    assert.equal(db.store.get('versions/v1').name, 'Budget v1');
  });

  it('refuses a number already locked and leaves it as it was', async () => {
    const db = fakeDb({ docs: { 'versions/v1': version(1) } });
    const store = createStore(db);
    const result = await store.lockVersion({ ...version(1), name: 'Overwrite' });
    assert.deepEqual(result, { ok: false, reason: 'taken' });
    assert.equal(db.store.get('versions/v1').name, 'Budget v1');
  });

  it('claims a number a lapsed lease left empty', async () => {
    const db = fakeDb({ docs: { 'versions/v2': {} } });
    const store = createStore(db);
    assert.equal((await store.lockVersion(version(2))).ok, true);
  });

  it('backs off while someone else holds the lease', async () => {
    const db = fakeDb();
    db.leases.set('versions/v1', 'someone else');
    const store = createStore(db);
    assert.deepEqual(await store.lockVersion(version(1)), { ok: false, reason: 'busy' });
    assert.equal(db.store.has('versions/v1'), false);
  });

  it('refuses to lock while read-only', async () => {
    const db = fakeDb();
    const store = createStore(db);
    store.setReadOnly(true);
    assert.deepEqual(await store.lockVersion(version(1)), { ok: false, reason: 'read_only' });
  });
});
