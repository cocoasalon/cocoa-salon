const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const jsx = (type, props) => ({ type, props });
function load(file, imports = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, Error, ...globals, require(name) {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error('Unexpected dependency: ' + name);
  } });
  return exports;
}
const mapper = load('src/features/productos/mappers/inventory-product.mapper.ts');
function item(id, canPublish) {
  return { id, canPublish, productName: `Producto ${id}`, brand: 'Marca', category: { name: 'Belleza' },
    supplier: { name: 'Proveedor' }, status: 'ACTIVE', totalStock: 12,
    details: [{ id: `${id}-variant`, sku: id, size: 'Única', color: '', stock: 12, minStock: 2, stockStatus: 'ALTO' }] };
}
const nodes = node => !node || typeof node !== 'object' ? []
  : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
const text = node => node == null || node === false ? '' : typeof node !== 'object' ? String(node)
  : [node.props?.children].flat(Infinity).map(text).join('');

// Runs the production hook with controlled effects, timers and service promises.
function hooks() {
  const slots = [], effects = new Map();
  let cursor = 0, pending = [], dirty = false, mounted = true;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], next => { if (!mounted) throw new Error('Write after unmount');
        const value = typeof next === 'function' ? next(slots[i]) : next;
        if (!Object.is(slots[i], value)) { slots[i] = value; dirty = true; }
      }];
    },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useEffect(setup, deps) { const i = cursor++;
      if (!effects.has(i) || !same(effects.get(i).deps, deps)) pending.push({ i, setup, deps });
    },
  };
  return { react, get dirty() { return dirty; },
    render(run) { cursor = 0; pending = []; dirty = false; return run(); },
    commit() { const scheduled = pending; pending = [];
      for (const effect of scheduled) { effects.get(effect.i)?.cleanup?.();
        effects.set(effect.i, { ...effect, cleanup: effect.setup() }); }
    },
    unmount() { mounted = false; for (const effect of effects.values()) effect.cleanup?.(); },
  };
}
function harness() {
  const state = hooks(), timers = new Map(), requests = [], details = [];
  let timerId = 0, now = 0, revision = 0, api;
  function request(target, arg) {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    target.push({ arg, resolve, reject }); return promise;
  }
  const { useInventorySelection } = load('src/features/productos/hooks/useInventorySelection.ts', {
    react: state.react,
    '@/features/inventario/services/inventory.service': {
      getInventory: query => request(requests, query), getInventoryById: id => request(details, id),
    },
    '@/features/productos/mappers/inventory-product.mapper': mapper,
  }, { window: {
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  } });
  function render() { api = state.render(() => useInventorySelection(revision)); state.commit(); }
  async function flush() { for (let i = 0; i < 10; i++) { await Promise.resolve(); if (state.dirty) render(); } }
  async function advance(ms) { now += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); void timer.callback(); }
    await flush();
  }
  render();
  return { get api() { return api; }, requests, details, flush, advance,
    async search(value) { api.setSearch(value); render(); await flush(); },
    async results(data) { requests.at(-1).resolve({ data }); await flush(); },
    async refresh() { revision++; render(); await flush(); },
    unmount: () => state.unmount(),
  };
}
async function searchResults(data) {
  const h = harness(); await h.flush(); await h.search('producto'); await h.advance(400); await h.results(data); return h;
}

test('mapper preserves publication eligibility without guessing missing association data', () => {
  for (const eligibility of [false, true, undefined]) {
    const view = mapper.mapInventoryToProductView(item('one', eligibility));
    assert.equal(view.canPublish, eligibility); assert.equal(view.variants[0].inventoryDetailId, 'one-variant');
  }
});
test('associated results stay visible, disabled and cannot invoke selection', () => {
  const changes = [];
  const { InventorySearchResults } = load('src/features/productos/components/InventorySearchResults.tsx', {
    'lucide-react': { Check: 'Check', LockKeyhole: 'Lock', Package: 'Package' },
  });
  const tree = InventorySearchResults({ results: [item('blocked', false), item('available', true)].map(mapper.mapInventoryToProductView),
    isLoading: false, hasSearched: true, error: null, onSelect: value => changes.push(value.inventoryId) });
  const buttons = nodes(tree).filter(node => node.type === 'button');
  assert.equal(buttons[0].props.disabled, true);
  assert.match(text(buttons[0]), /ya está registrado en el catálogo/);
  buttons[0].props.onClick(); assert.deepEqual(changes, []);
  assert.equal(buttons[1].props.disabled, false);
  buttons[1].props.onClick(); assert.deepEqual(changes, ['available']);
});
test('search waits 400ms and clears old results immediately when the query changes', async () => {
  const h = harness(); await h.flush(); await h.search('p'); await h.advance(500); assert.equal(h.requests.length, 0);
  await h.search('producto'); await h.advance(399); assert.equal(h.requests.length, 0);
  await h.advance(1); await h.results([item('old', true)]); assert.equal(h.api.results.length, 1);
  await h.search('otro'); assert.equal(h.api.results.length, 0);
  assert.equal(await h.api.selectInventory('old'), false); assert.equal(h.details.length, 0);
});
test('blocked and out of stock results never request details', async () => {
  const h = await searchResults([item('associated', false), { ...item('empty', true), status: 'OUT_OF_STOCK' }]);
  assert.equal(await h.api.selectInventory('associated'), false);
  assert.equal(await h.api.selectInventory('empty'), false); assert.equal(h.details.length, 0);
});
test('available result loads its own variants and allows legacy payloads without canPublish', async () => {
  const h = await searchResults([item('available')]);
  const selection = h.api.selectInventory('available'); h.details[0].resolve({ data: item('available') });
  assert.equal(await selection, true); await h.flush();
  assert.equal(h.api.selectedInventory.inventoryId, 'available');
  assert.equal(h.api.selectedInventory.variants[0].inventoryDetailId, 'available-variant');
});
test('detail can reject an association created since the list was loaded', async () => {
  const h = await searchResults([item('one', true)]);
  const selection = h.api.selectInventory('one'); h.details[0].resolve({ data: item('one', false) });
  assert.equal(await selection, false); await h.flush();
  assert.equal(h.api.selectedInventory, null); assert.equal(h.api.results[0].canPublish, false);
  assert.match(h.api.error, /ya está registrado/);
});
test('changing query clears the chosen product and variants', async () => {
  const h = await searchResults([item('one', true)]);
  const selection = h.api.selectInventory('one'); h.details[0].resolve({ data: item('one', true) });
  await selection; await h.flush(); assert.ok(h.api.selectedInventory);
  await h.search('otro'); assert.equal(h.api.selectedInventory, null);
});
test('changing query while details load ignores the previous response', async () => {
  const h = await searchResults([item('one', true)]);
  const selection = h.api.selectInventory('one'); await h.search('otro');
  h.details[0].resolve({ data: item('one', true) }); assert.equal(await selection, false);
  await h.flush(); assert.equal(h.api.selectedInventory, null);
});
test('only the latest product selection can load variants', async () => {
  const h = await searchResults([item('one', true), item('two', true)]);
  const first = h.api.selectInventory('one'), second = h.api.selectInventory('two');
  h.details[1].resolve({ data: item('two', true) }); assert.equal(await second, true); await h.flush();
  h.details[0].resolve({ data: item('one', true) }); assert.equal(await first, false); await h.flush();
  assert.equal(h.api.selectedInventory.inventoryId, 'two');
});
test('an old search cannot repopulate a cleared or shorter search', async () => {
  const h = harness(); await h.flush(); await h.search('producto'); await h.advance(400);
  await h.search('p'); h.requests[0].resolve({ data: [item('old', true)] }); await h.flush();
  assert.equal(h.api.results.length, 0); assert.equal(h.api.hasSearched, false);
});
test('refresh invalidates selection and rechecks the current search', async () => {
  const h = await searchResults([item('one', true)]);
  await h.refresh(); assert.equal(h.api.results.length, 0); await h.advance(400);
  assert.equal(h.requests.length, 2); await h.results([item('one', false)]);
  assert.equal(await h.api.selectInventory('one'), false); assert.equal(h.details.length, 0);
});
test('refresh invalidates details already in flight', async () => {
  const h = await searchResults([item('one', true)]);
  const selection = h.api.selectInventory('one'); await h.refresh();
  h.details[0].resolve({ data: item('one', true) }); assert.equal(await selection, false);
  await h.flush(); assert.equal(h.api.selectedInventory, null);
});
test('unmount ignores both list and detail responses', async () => {
  const h = await searchResults([item('one', true)]);
  const selection = h.api.selectInventory('one'); h.unmount();
  h.details[0].resolve({ data: item('one', true) }); assert.equal(await selection, false);
  const list = harness(); await list.flush(); await list.search('producto'); await list.advance(400); list.unmount();
  list.requests[0].resolve({ data: [item('one', true)] }); await Promise.resolve();
});

function publishHarness(create) {
  const state = hooks(), requests = [], routes = [];
  const { default: Page } = load('src/features/productos/components/ProductPublishPage.tsx', {
    react: state.react, 'next/navigation': { useRouter: () => ({ push: route => routes.push(route) }) },
    '@/features/productos/components/ProductForm': { ProductForm: 'Form' },
    '@/features/productos/components/ConfirmDiscountModal': { ConfirmDiscountModal: 'Discount' },
    '@/features/productos/components/ProductResultModal': { ProductResultModal: 'Result' },
    '@/features/productos/hooks/useCreateProduct': { useCreateProduct: () => ({ create: request => { requests.push(request); return create(request); } }) },
    '@/features/productos/hooks/useUploadProductImages': { useUploadProductImages: () => ({ uploadImages: async () => ['image.jpg'] }) },
    '@/features/productos/services/product-errors': { isProductHttpError: error => error && typeof error.status === 'number' },
    '@/features/productos/mappers/product-form.mapper': { mapProductFormToCreateRequest: values => values },
    '@/features/productos/utils/calculateProductPreviewPrice': { calculateProductPreviewPrice: value => Number(value) },
  });
  let tree;
  function render() { tree = state.render(Page); state.commit(); }
  render();
  const find = type => nodes(tree).find(node => node.type === type).props;
  return { find, requests, routes, async submit(values = {}) {
    await find('Form').onSubmit({ inventoryId: 'one', applyDiscount: false, ...values }, [], []); render();
  } };
}
test('successful creation invalidates search while preserving the success flow', async () => {
  const h = publishHarness(async () => ({ status: 'ACTIVE', commercialName: 'Producto' }));
  await h.submit(); assert.equal(h.find('Form').inventoryRefreshKey, 1);
  assert.equal(h.find('Result').type, 'success'); h.find('Result').onClose(); assert.deepEqual(h.routes, ['/productos']);
});
test('HTTP 409 association conflict invalidates selection and keeps its dedicated message', async () => {
  const h = publishHarness(async () => { throw { status: 409, message: 'El inventario ya se encuentra asociado a un producto activo' }; });
  await h.submit(); assert.equal(h.find('Form').inventoryRefreshKey, 1);
  assert.equal(h.find('Result').title, 'Producto ya registrado'); assert.equal(h.find('Result').errorActionLabel, 'Aceptar');
  assert.equal(h.requests.length, 1);
});
test('other HTTP 409 errors keep their own message and do not claim a duplicate', async () => {
  const h = publishHarness(async () => { throw { status: 409, message: 'El inventario no tiene stock disponible' }; });
  await h.submit(); assert.equal(h.find('Form').inventoryRefreshKey, 0);
  assert.equal(h.find('Result').message, 'El inventario no tiene stock disponible');
});

function formHarness(mode = 'create') {
  const state = hooks(), writes = [], errors = [], submissions = [], selections = [];
  const inventory = mapper.mapInventoryToProductView(item('one', true));
  const values = { inventoryId: 'one', imageUrls: ['existing.jpg'] };
  const selection = { selectedInventory: inventory, search: '', results: [], isLoading: false, error: null, hasSearched: false,
    setSearch(value) { selection.search = value; selection.selectedInventory = null; },
    async selectInventory(id) { selections.push(id); return true; },
  };
  const setValue = (key, value) => { writes.push({ key, value }); values[key] = value; };
  const { ProductForm } = load('src/features/productos/components/ProductForm.tsx', {
    react: state.react,
    '@/hooks/useOwnedObjectUrls': { useOwnedObjectUrls: () => ({ createObjectURL() {}, releaseObjectURL() {} }) },
    'react-hook-form': { useForm: () => ({ register() {}, control: {}, watch() {}, setValue,
      setError: (...args) => errors.push(args), handleSubmit: callback => () => callback(values), formState: { errors: {}, isSubmitting: false } }),
      useWatch: () => values.imageUrls },
    '@hookform/resolvers/zod': { zodResolver() {} },
    './ProductInventoryPanel': { ProductInventoryPanel: 'InventoryPanel' },
    './ProductManualFields': { ProductManualFields: 'ManualFields' },
    '@/features/productos/hooks/useInventorySelection': { useInventorySelection: () => selection },
    '@/features/productos/schemas/product.schema': { productFormSchema: {} },
    '@/features/productos/utils/image-validation': { MAX_PRODUCT_IMAGES: 10, validateProductImage: () => ({ valid: true }) },
  });
  let tree, revision = 0;
  function render() { tree = state.render(() => ProductForm({ mode, inventory, defaultValues: values,
    inventoryRefreshKey: revision, onClose() {}, onSubmit: (...args) => submissions.push(args) })); state.commit(); }
  render();
  return { values, selection, writes, errors, submissions, selections, render,
    panel: () => nodes(tree).find(node => node.type === 'InventoryPanel').props,
    manual: () => nodes(tree).find(node => node.type === 'ManualFields').props,
    async submit() { return tree.props.onSubmit(); },
    refresh() { revision++; render(); },
  };
}
test('form clears inventoryId and old variants as soon as another search is typed', () => {
  const h = formHarness(); h.values.inventoryId = 'one';
  h.panel().onInventorySearchChange('otro'); h.render();
  assert.equal(h.values.inventoryId, ''); assert.equal(h.panel().inventory, null);
});
test('form rejects blocked selection before loading details or altering its chosen product', async () => {
  const h = formHarness(); h.values.inventoryId = 'one';
  await h.panel().onSelectInventory(mapper.mapInventoryToProductView(item('blocked', false)));
  assert.equal(h.selections.length, 0); assert.equal(h.values.inventoryId, 'one');
});
test('form cannot submit stale inventoryId or variants while a new selection loads', async () => {
  const h = formHarness(); h.values.inventoryId = 'old';
  await h.submit(); assert.equal(h.submissions.length, 0); assert.equal(h.errors[0][0], 'inventoryId');
});
test('valid submission sends only the selected product variants', async () => {
  const h = formHarness(); h.values.inventoryId = 'one'; await h.submit();
  assert.equal(h.submissions.length, 1);
  assert.equal(h.submissions[0][2][0].inventoryDetailId, 'one-variant');
});
test('refresh clears inventoryId without discarding manual fields or images', () => {
  const h = formHarness(); h.values.inventoryId = 'one'; h.values.commercialName = 'Mi producto'; h.refresh();
  assert.equal(h.values.inventoryId, ''); assert.equal(h.values.commercialName, 'Mi producto');
  assert.equal(h.manual().images[0].previewUrl, 'existing.jpg');
});
test('editing an existing catalog product retains its inventory relation', async () => {
  const h = formHarness('edit'); assert.equal(h.values.inventoryId, 'one');
  await h.submit(); assert.equal(h.submissions.length, 1);
});
