const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function compile(relativePath) {
  return ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } },
  ).outputText;
}

const hookSource = compile("src/features/compras/hooks/usePurchaseSuppliers.ts");
const debounceSource = compile("src/hooks/useDebouncedCallback.ts");
const plain = (value) => JSON.parse(JSON.stringify(value));

function supplier(id, provider = `Proveedor ${id}`) {
  return { id: String(id), provider, phone: "", contactName: "", email: "", address: "" };
}

function page(data, number = 1, totalPages = 1, total = data.length) {
  return { data, pagination: { page: number, limit: 20, totalPages, total } };
}

/** Minimal hook runner: real hook/debounce code, controlled effects, promises and timers. */
function harness(initialSearch = "") {
  const slots = [], effects = new Map(), timers = new Map(), requests = [];
  let cursor = 0, pending = [], dirty = false, mounted = true, search = initialSearch;
  let result, now = 0, timerId = 0, writesAfterUnmount = 0;
  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (value) => {
        if (!mounted) { writesAfterUnmount++; return; }
        const next = typeof value === "function" ? value(slots[index]) : value;
        if (!Object.is(slots[index], next)) { slots[index] = next; dirty = true; }
      }];
    },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useCallback(callback, deps) {
      const index = cursor++, old = slots[index];
      if (!old || !sameDeps(old.deps, deps)) slots[index] = { callback, deps };
      return slots[index].callback;
    },
    useEffect(setup, deps) {
      const index = cursor++, old = effects.get(index);
      if (!old || !sameDeps(old.deps, deps)) pending.push({ index, setup, deps });
    },
  };
  function setTimeoutFake(callback, delay) {
    const id = ++timerId;
    timers.set(id, { callback, at: now + delay });
    return id;
  }
  function clearTimeoutFake(id) { timers.delete(id); }
  function load(source, imports) {
    const exports = {};
    vm.runInNewContext(source, {
      exports, Error, setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake,
      require(specifier) {
        if (Object.hasOwn(imports, specifier)) return imports[specifier];
        throw new Error(`Unexpected import: ${specifier}`);
      },
    });
    return exports;
  }
  const debounce = load(debounceSource, { react });
  const { usePurchaseSuppliers } = load(hookSource, {
    react,
    "@/hooks/useDebouncedCallback": debounce,
    "@/features/proveedores/services/getProveedores": {
      getProveedores(query) {
        let resolve, reject;
        const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
        requests.push({ query: plain(query), resolve, reject });
        return promise;
      },
    },
  });
  function render() {
    dirty = false; cursor = 0; pending = [];
    result = usePurchaseSuppliers(search);
  }
  function commit() {
    const scheduled = pending;
    pending = [];
    for (const effect of scheduled) {
      effects.get(effect.index)?.cleanup?.();
      effects.set(effect.index, { ...effect, cleanup: effect.setup() });
    }
  }
  async function flush() {
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
      if (mounted && dirty) { render(); commit(); }
    }
  }
  function update(nextSearch) { search = nextSearch; render(); commit(); }
  async function advance(ms) {
    const target = now + ms;
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]); next[1].callback(); await flush();
    }
    now = target; await flush();
  }
  function unmount() {
    mounted = false;
    for (const effect of effects.values()) effect.cleanup?.();
  }
  function replay() {
    for (const effect of effects.values()) effect.cleanup?.();
    for (const effect of effects.values()) effect.cleanup = effect.setup();
  }
  render(); commit();
  return {
    requests, flush, update, advance, unmount, replay,
    get current() { return result; },
    get pendingTimers() { return timers.size; },
    get writesAfterUnmount() { return writesAfterUnmount; },
  };
}

test("loads only the initial 20 suppliers from a simulated 5,000-record catalogue", async () => {
  const catalogue = Array.from({ length: 5000 }, (_, i) => supplier(i + 1));
  const h = harness();
  assert.equal(h.current.loading, true);
  await h.flush();
  assert.deepEqual(h.requests.map(({ query }) => query), [{ search: "", page: 1, limit: 20 }]);
  h.requests[0].resolve(page(catalogue.slice(0, 20), 1, 250, 5000)); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.current.suppliers.length, 20);
  assert.equal(h.current.hasMore, true);
  assert.equal(h.current.loading, false);
  h.unmount();
});

test("an initial nonempty search loads immediately and trims the query", async () => {
  const h = harness("  Iris  "); await h.flush();
  assert.deepEqual(h.requests[0].query, { search: "Iris", page: 1, limit: 20 });
  assert.equal(h.pendingTimers, 0);
  h.unmount();
});

test("loads one page on demand, blocks repeated clicks and deduplicates overlapping IDs", async () => {
  const h = harness(); await h.flush();
  h.requests[0].resolve(page([supplier(1), supplier(2)], 1, 2, 3)); await h.flush();
  h.current.loadMore(); h.current.loadMore(); await h.flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].query.page, 2);
  assert.equal(h.current.loadingMore, true);
  assert.equal(h.current.loading, false);
  assert.equal(h.current.suppliers.length, 2);
  h.requests[1].resolve(page([supplier(2, "Actualizado"), supplier(3), supplier(3)], 2, 2, 3)); await h.flush();
  assert.deepEqual(h.current.suppliers.map((item) => item.id).join(","), "1,2,3");
  assert.equal(h.current.suppliers[1].provider, "Actualizado");
  assert.equal(h.current.hasMore, false);
  assert.equal(h.current.loadingMore, false);
  h.current.loadMore(); assert.equal(h.requests.length, 2);
  h.unmount();
});

test("an empty result has no next page", async () => {
  const h = harness(); await h.flush();
  h.requests[0].resolve(page([], 1, 0, 0)); await h.flush();
  assert.equal(h.current.suppliers.length, 0);
  assert.equal(h.current.hasMore, false);
  assert.equal(h.current.error, null);
  assert.equal(h.current.loading, false);
  h.current.loadMore(); h.current.retry(); assert.equal(h.requests.length, 1);
  h.unmount();
});

test("search waits 300 ms, resets the page and never exposes previous options during debounce", async () => {
  const h = harness(); await h.flush();
  h.requests[0].resolve(page([supplier(1)], 1, 8)); await h.flush();
  h.update("Ir");
  assert.equal(h.current.loading, true);
  assert.equal(h.current.suppliers.length, 0);
  h.current.loadMore(); await h.advance(299); assert.equal(h.requests.length, 1);
  h.update("Iris"); await h.advance(299); assert.equal(h.requests.length, 1);
  await h.advance(1);
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[1].query, { search: "Iris", page: 1, limit: 20 });
  h.requests[1].resolve(page([supplier(80, "Iris")])); await h.flush();
  assert.equal(h.current.suppliers[0].provider, "Iris");
  h.unmount();
});

test("ignores a pending first-page response when search changes before its debounce finishes", async () => {
  const h = harness(); await h.flush();
  h.update("Iris"); await h.flush();
  h.requests[0].resolve(page([supplier(1, "Obsoleto")])); await h.flush();
  assert.equal(h.current.suppliers.length, 0);
  assert.equal(h.current.loading, true);
  await h.advance(300);
  h.requests[1].resolve(page([supplier(2, "Iris")])); await h.flush();
  assert.equal(h.current.suppliers[0].provider, "Iris");
  h.unmount();
});

test("a slower old search cannot replace the latest search results or loading state", async () => {
  const h = harness("Antiguo"); await h.flush();
  h.update("Nuevo"); await h.advance(300);
  h.requests[1].resolve(page([supplier(2, "Nuevo")])); await h.flush();
  h.requests[0].resolve(page([supplier(1, "Antiguo")])); await h.flush();
  assert.equal(h.current.suppliers[0].provider, "Nuevo");
  assert.equal(h.current.loading, false);
  h.unmount();
});

test("a pending next page cannot append suppliers to a new search", async () => {
  const h = harness(); await h.flush();
  h.requests[0].resolve(page([supplier(1)], 1, 4)); await h.flush();
  h.current.loadMore(); await h.flush();
  h.update("Iris"); await h.flush();
  h.requests[1].resolve(page([supplier(2)], 2, 4)); await h.flush();
  assert.equal(h.current.suppliers.length, 0);
  assert.equal(h.current.loading, true);
  assert.equal(h.current.loadingMore, false);
  await h.advance(300);
  h.requests[2].resolve(page([supplier(3, "Iris")])); await h.flush();
  assert.equal(h.current.suppliers.map((item) => item.id).join(","), "3");
  h.unmount();
});

test("first-page failure exposes an error and retries that page without duplicate requests", async () => {
  const h = harness(); await h.flush();
  h.requests[0].reject(new Error("Sin conexi\u00f3n")); await h.flush();
  assert.equal(h.current.error, "Sin conexi\u00f3n");
  assert.equal(h.current.loading, false);
  h.current.retry(); h.current.retry(); await h.flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].query.page, 1);
  assert.equal(h.current.error, null);
  h.requests[1].resolve(page([supplier(1)])); await h.flush();
  assert.equal(h.current.suppliers.length, 1);
  h.unmount();
});

test("next-page failure preserves prior results and retries exactly the failed page", async () => {
  const h = harness(); await h.flush();
  h.requests[0].resolve(page([supplier(1)], 1, 3)); await h.flush();
  h.current.loadMore(); await h.flush();
  h.requests[1].reject(new Error("Tiempo agotado")); await h.flush();
  assert.equal(h.current.suppliers[0].id, "1");
  assert.equal(h.current.error, "Tiempo agotado");
  assert.equal(h.current.hasMore, true);
  assert.equal(h.current.loadingMore, false);
  h.current.loadMore(); assert.equal(h.requests.length, 2);
  h.current.retry(); h.current.retry(); await h.flush();
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].query.page, 2);
  h.requests[2].resolve(page([supplier(2)], 2, 3)); await h.flush();
  assert.equal(h.current.suppliers.map((item) => item.id).join(","), "1,2");
  h.current.loadMore(); assert.equal(h.requests[3].query.page, 3);
  h.unmount();
});

test("late failures from an old search do not replace the active error state", async () => {
  const h = harness(); await h.flush();
  h.update("Iris"); await h.advance(300);
  h.requests[1].resolve(page([supplier(2)])); await h.flush();
  h.requests[0].reject(new Error("Error obsoleto")); await h.flush();
  assert.equal(h.current.error, null);
  assert.equal(h.current.suppliers[0].id, "2");
  h.unmount();
});

test("unmount cancels debounce and ignores a response already in flight", async () => {
  const h = harness(); await h.flush();
  h.update("Iris"); await h.flush();
  assert.equal(h.pendingTimers, 1);
  const { loadMore, retry } = h.current;
  h.unmount(); assert.equal(h.pendingTimers, 0);
  h.requests[0].resolve(page([supplier(1)])); await h.flush();
  loadMore(); retry(); await h.advance(1000);
  assert.equal(h.requests.length, 1);
  assert.equal(h.writesAfterUnmount, 0);
});

test("unmount before the initial microtask starts does not issue a request", async () => {
  const h = harness(); h.unmount(); await h.flush();
  assert.equal(h.requests.length, 0);
  assert.equal(h.writesAfterUnmount, 0);
});

test("Strict Mode effect replay starts only the active initial request immediately", async () => {
  const h = harness(); h.replay(); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.pendingTimers, 0);
  h.requests[0].resolve(page([supplier(1)])); await h.flush();
  assert.equal(h.current.suppliers.length, 1);
  h.unmount();
});

test("whitespace-only query changes do not start extra requests", async () => {
  const h = harness("Iris"); await h.flush();
  h.requests[0].resolve(page([supplier(1)])); await h.flush();
  h.update(" Iris  "); await h.advance(1000);
  assert.equal(h.requests.length, 1);
  assert.equal(h.current.loading, false);
  h.unmount();
});

test("unknown failure payload uses a readable fallback", async () => {
  const h = harness(); await h.flush();
  h.requests[0].reject(null); await h.flush();
  assert.equal(h.current.error, "No se pudieron cargar los proveedores.");
  h.unmount();
});
