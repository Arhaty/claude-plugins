/*
 * The dashboard's data layer: every read and write of the artifact database goes through
 * createStore. It has no DOM and no imports, so test/store.test.mjs runs it against a fake
 * database with the same API.
 *
 * Paths (section 6 of the spec):
 *
 *   model/structure, model/mapping      written by /budget:setup (admin)
 *   versions/v<n>                       locked versions, written once, never updated (admin)
 *   drafts/main                         the draft for the next version
 *   scenarios/<id>, initiatives/<id>    one document each
 *   actuals/<YYYY-MM>, costs/<YYYY-MM>  one month each; costs are entered by hand
 *
 * Rules on the platform keep viewers from writing and Contributors from writing model/ and
 * versions/. Versions being append-only is this code's promise, not the platform's.
 */
function createStore(db, { onChange = () => {}, onError = () => {} } = {}) {
  const data = {
    structure: null,
    mapping: null,
    versions: [],
    draft: null,
    scenarios: {},
    initiatives: [],
    actuals: {},
    costs: {},
  };
  const SOURCES = [
    'structure',
    'mapping',
    'versions',
    'draft',
    'scenarios',
    'initiatives',
    'actuals',
    'costs',
  ];
  const confirmed = new Set();
  const failed = new Set();
  const stops = [];
  let readOnly = false;

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const changed = (source, fromCache) => {
    if (!fromCache) confirmed.add(source);
    onChange(source);
  };
  const lost = (source) => (e) => {
    failed.add(source);
    onError({ source, code: e?.code ?? 'unavailable', message: e?.message ?? '' });
  };

  function watchDoc(path, source, apply) {
    stops.push(
      db.doc(path).onSnapshot((snap) => {
        apply(snap.exists ? clone(snap.data()) : null);
        changed(source, snap.metadata.fromCache);
      }, lost(source))
    );
  }
  function watchCollection(path, source, apply) {
    stops.push(
      db.collection(path).onSnapshot((snap) => {
        apply(snap.docs.map((d) => [d.id, clone(d.data())]));
        changed(source, snap.metadata.fromCache);
      }, lost(source))
    );
  }

  watchDoc('model/structure', 'structure', (v) => (data.structure = v));
  watchDoc('model/mapping', 'mapping', (v) => (data.mapping = v));
  watchDoc('drafts/main', 'draft', (v) => (data.draft = v));
  watchCollection('versions', 'versions', (docs) => {
    data.versions = docs
      .map(([, v]) => v)
      .filter((v) => Number.isInteger(v?.number))
      .sort((a, b) => a.number - b.number);
  });
  watchCollection('scenarios', 'scenarios', (docs) => (data.scenarios = Object.fromEntries(docs)));
  watchCollection('initiatives', 'initiatives', (docs) => {
    data.initiatives = docs.map(([id, v]) => ({ ...v, id }));
  });
  watchCollection('actuals', 'actuals', (docs) => (data.actuals = Object.fromEntries(docs)));
  watchCollection('costs', 'costs', (docs) => (data.costs = Object.fromEntries(docs)));

  // One write at a time per document, in the order they were asked for.
  const queues = new Map();
  function write(path, op) {
    if (readOnly) return Promise.resolve(false);
    const run = async () => {
      try {
        await op(db.doc(path));
        return true;
      } catch (e) {
        if (e?.code === 'unavailable') {
          await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
          try {
            await op(db.doc(path));
            return true;
          } catch (again) {
            e = again;
          }
        }
        if (e?.code === 'invalid_argument' || e?.code === 'revoked' || e?.code === 'not_granted') {
          readOnly = true;
        }
        onError({
          source: path,
          code: e?.code ?? 'unavailable',
          message: e?.message ?? '',
          write: true,
        });
        return false;
      }
    };
    const next = (queues.get(path) ?? Promise.resolve()).then(run);
    queues.set(path, next);
    return next;
  }

  const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
  const ID = /^[a-z][a-z0-9_]{0,39}$/;

  return {
    data,

    /** Every source has answered from the store itself, or failed. */
    ready: () => SOURCES.every((s) => confirmed.has(s) || failed.has(s)),

    /** The store answered and there is no model: /budget:setup hasn't run. */
    empty: () => confirmed.has('structure') && data.structure === null,

    readOnly: () => readOnly,
    setReadOnly: (v) => (readOnly = Boolean(v)),

    /** Actuals in the engine's shape: each month's hand-entered costs folded in. */
    actualsForEngine() {
      const out = {};
      const months = new Set([...Object.keys(data.actuals), ...Object.keys(data.costs)]);
      for (const m of months) {
        out[m] = { ...(data.actuals[m] ?? { closed: false }) };
        if (data.costs[m]) out[m].costs = { ...data.costs[m] };
      }
      return out;
    },

    saveInitiative(x) {
      if (!ID.test(x.id)) return Promise.resolve(false);
      return write(`initiatives/${x.id}`, (ref) => ref.set(clone(x)));
    },
    deleteInitiative(id) {
      if (!ID.test(id)) return Promise.resolve(false);
      return write(`initiatives/${id}`, (ref) => ref.delete());
    },

    saveDraft(assumptions, base) {
      return write('drafts/main', (ref) => ref.set({ base, assumptions: clone(assumptions) }));
    },

    saveScenario(id, scenario) {
      if (!ID.test(id)) return Promise.resolve(false);
      return write(`scenarios/${id}`, (ref) => ref.set(clone(scenario)));
    },
    deleteScenario(id) {
      if (!ID.test(id)) return Promise.resolve(false);
      return write(`scenarios/${id}`, (ref) => ref.delete());
    },

    /** A month's actuals, without costs: those live in costs/<month>. */
    saveActuals(month, doc) {
      if (!MONTH.test(month)) return Promise.resolve(false);
      const { costs, ...rest } = doc;
      return write(`actuals/${month}`, (ref) => ref.set(clone(rest)));
    },
    saveCosts(month, costs) {
      if (!MONTH.test(month)) return Promise.resolve(false);
      return write(`costs/${month}`, (ref) => ref.set(clone(costs)));
    },

    /**
     * Lock a version under the next free number. The number is claimed with a short lease
     * so two editors locking at once can't both write v<n>; an existing version is never
     * overwritten. Resolves { ok, number } or { ok: false, reason }.
     */
    async lockVersion(version) {
      if (readOnly) return { ok: false, reason: 'read_only' };
      const ref = db.doc(`versions/v${version.number}`);
      try {
        const lease = await ref.acquire({
          holder: `lock-${version.number}-${Math.random()}`,
          ttlMs: 10000,
        });
        if (!lease.acquired) return { ok: false, reason: 'busy' };
        const snap = await ref.get();
        // A lease can leave an empty document behind: only a body with a number is a version.
        if (snap.exists && snap.data()?.number !== undefined) return { ok: false, reason: 'taken' };
        await ref.set(clone(version));
        return { ok: true, number: version.number };
      } catch (e) {
        if (e?.code === 'invalid_argument') readOnly = true;
        onError({
          source: 'versions',
          code: e?.code ?? 'unavailable',
          message: e?.message ?? '',
          write: true,
        });
        return { ok: false, reason: e?.code ?? 'unavailable' };
      }
    },

    stop() {
      for (const s of stops) s();
    },
  };
}
