const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const jsx = (type, props) => ({ type, props });
function load(file, imports = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error('Unexpected dependency ' + name);
  } });
  return exports;
}
function descendants(node) {
  if (!node || typeof node !== 'object') return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(descendants)];
}
function text(node) {
  if (node == null || node === false) return '';
  if (typeof node !== 'object') return String(node);
  return [node.props?.children].flat(Infinity).map(text).join('');
}
function stateHooks() {
  const slots = [];
  let cursor = 0;
  return {
    reset() { cursor = 0; },
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
        return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
      },
      useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
      useCallback(callback) { return callback; },
    },
  };
}
const options = [
  { id: 'iris-a', provider: 'Iris Comercial' },
  { id: 'iris-b', provider: 'Iris Distribuciones' },
];

// Render the production component with stateful React hooks and controlled server
// results. These tests exercise event decisions; native focus is checked in browser.
function comboboxHarness(props = {}) {
  const hooks = stateHooks(), changes = [], queries = [], scrolls = [];
  let state = { suppliers: options, loading: false, loadingMore: false, error: null, hasMore: false };
  let tree, dismissal, focused = 0, more = 0, retries = 0;
  let currentProps = {
    id: 'purchase-supplier', value: '', selectedLabel: '', labelledBy: 'supplier-label',
    onChange(supplier) {
      changes.push(supplier);
      currentProps = { ...currentProps, value: supplier.id, selectedLabel: supplier.provider };
    },
    ...props,
  };
  const { SupplierCombobox } = load('src/features/compras/components/form/SupplierCombobox.tsx', {
    react: hooks.react,
    'lucide-react': { Check: 'Check', ChevronDown: 'ChevronDown' },
    '@/hooks/useDismissibleLayer': { useDismissibleLayer(config) { dismissal = config; } },
    '../../hooks/usePurchaseSuppliers': { usePurchaseSuppliers(query) {
      queries.push(query);
      return { ...state, loadMore() { more++; }, retry() { retries++; } };
    } },
  });
  function render() {
    hooks.reset();
    tree = SupplierCombobox(currentProps);
    for (const node of descendants(tree)) {
      if (!node.props.ref) continue;
      node.props.ref.current = node.type === 'input'
        ? { focus() { focused++; } }
        : node.type === 'ul'
          ? { children: descendants(node).filter(child => child.props.role === 'option').map(child => ({
            scrollIntoView() { scrolls.push(child.props.id); },
          })) }
          : { contains(target) { return target === 'inside'; } };
    }
    return tree;
  }
  const find = predicate => descendants(tree).find(predicate);
  const input = () => find(node => node.props.role === 'combobox');
  const byRole = role => descendants(tree).filter(node => node.props.role === role);
  const button = label => find(node => node.type === 'button' && (text(node) === label || node.props['aria-label'] === label));
  const key = (key, composing = false) => {
    const event = { key, nativeEvent: { isComposing: composing }, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    input().props.onKeyDown(event);
    tree.props.onKeyDown(event);
    render();
    return event;
  };
  render();
  return {
    render, input, byRole, button, key, changes, queries, scrolls,
    get tree() { return tree; }, get dismissal() { return dismissal; },
    get focused() { return focused; }, get more() { return more; }, get retries() { return retries; },
    result(next) { state = { ...state, ...next }; render(); },
    focus() { input().props.onFocus(); render(); },
    search(value) { input().props.onChange({ target: { value } }); render(); },
    blur(target = null) { tree.props.onBlur({ currentTarget: { contains: value => value === 'inside' }, relatedTarget: target }); render(); },
  };
}

test('combobox exposes label, description, required and invalid semantics without an empty list', () => {
  const h = comboboxHarness({ describedBy: 'supplier-error', invalid: true });
  assert.equal(h.input().props['aria-labelledby'], 'supplier-label');
  assert.equal(h.input().props['aria-describedby'], 'supplier-error');
  assert.equal(h.input().props['aria-required'], 'true');
  assert.equal(h.input().props['aria-invalid'], true);
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.input().props['aria-controls'], undefined);
  assert.equal(h.byRole('listbox').length, 0);
});

test('focus opens a labelled listbox and marks the controlled selection', () => {
  const h = comboboxHarness({ value: 'iris-b', selectedLabel: 'Iris Distribuciones' });
  assert.equal(h.input().props.value, 'Iris Distribuciones');
  h.focus();
  assert.equal(h.input().props['aria-expanded'], true);
  assert.equal(h.input().props['aria-controls'], h.byRole('listbox')[0].props.id);
  assert.equal(h.byRole('option')[0].props['aria-selected'], false);
  assert.equal(h.byRole('option')[1].props['aria-selected'], true);
  assert.match(text(h.tree), /Seleccionado: Iris Distribuciones/);
});

test('ArrowDown and ArrowUp move a valid active descendant and Enter selects exactly once', () => {
  const h = comboboxHarness();
  assert.equal(h.key('ArrowDown').prevented, true);
  assert.equal(h.input().props['aria-activedescendant'], h.byRole('option')[0].props.id);
  h.key('ArrowDown');
  assert.equal(h.input().props['aria-activedescendant'], h.byRole('option')[1].props.id);
  h.key('ArrowDown');
  assert.equal(h.input().props['aria-activedescendant'], h.byRole('option')[1].props.id);
  h.key('ArrowUp');
  assert.equal(h.input().props['aria-activedescendant'], h.byRole('option')[0].props.id);
  const enter = h.key('Enter');
  assert.equal(enter.prevented, true);
  assert.deepEqual(h.changes, [options[0]]);
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  assert.equal(h.input().props.value, options[0].provider);
  assert.equal(h.focused, 1);
  assert.ok(h.scrolls.length >= 3);
});

test('click reopens a focused input after selection and starts a new search without changing supplier', () => {
  const h = comboboxHarness();
  h.focus(); h.search('Iris'); h.key('ArrowDown'); h.key('Enter');
  assert.equal(h.input().props.value, options[0].provider);
  h.input().props.onClick(); h.render();
  assert.equal(h.input().props['aria-expanded'], true);
  assert.equal(h.input().props.value, '');
  assert.equal(h.queries.at(-1), '');
  assert.deepEqual(h.changes, [options[0]]);
  h.search('no-match'); h.result({ suppliers: [] }); h.key('Escape');
  assert.equal(h.input().props.value, options[0].provider);
  assert.deepEqual(h.changes, [options[0]]);
});

test('ArrowUp opens at the last result while Enter with no active option does not select', () => {
  const h = comboboxHarness();
  h.focus();
  assert.equal(h.key('Enter').prevented, true);
  assert.equal(h.changes.length, 0);
  h.key('Escape');
  h.key('ArrowUp');
  assert.equal(h.input().props['aria-activedescendant'], h.byRole('option')[1].props.id);
});

test('Escape closes only the popup and restores the selected label without changing supplier', () => {
  const h = comboboxHarness({ value: 'legacy-id', selectedLabel: 'Historico S.A.' });
  h.focus(); h.search('another supplier');
  const event = h.key('Escape');
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
  assert.equal(h.input().props.value, 'Historico S.A.');
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.changes.length, 0);
  assert.equal(h.dismissal.enabled, false);
});

test('query changes clear the active descendant without changing the supplier selection', () => {
  const h = comboboxHarness({ value: 'iris-a', selectedLabel: 'Iris Comercial' });
  h.focus(); h.key('ArrowDown');
  h.search('Iris');
  assert.equal(h.queries.at(-1), 'Iris');
  assert.equal(h.input().props.value, 'Iris');
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  assert.equal(h.changes.length, 0);
  h.result({ suppliers: [] });
  assert.match(text(h.tree), /Seleccionado: Iris Comercial/);
  assert.match(text(h.tree), /No se encontraron proveedores/);
  h.blur();
  assert.equal(h.input().props.value, 'Iris Comercial');
});

test('a historical supplier outside the current page remains visible even after a failed search', () => {
  const h = comboboxHarness({ value: 'outside-page', selectedLabel: 'Antiguo 2000 S.A.' });
  h.focus(); h.search('no-match');
  h.result({ suppliers: [], error: 'Sin conexion' });
  assert.match(text(h.tree), /Seleccionado: Antiguo 2000 S.A./);
  assert.equal(h.changes.length, 0);
  h.key('Escape');
  assert.equal(h.input().props.value, 'Antiguo 2000 S.A.');
  h.focus();
  assert.equal(h.queries.at(-1), '');
});

test('loading hides stale options and exposes a busy list and status', () => {
  const h = comboboxHarness();
  h.focus(); h.key('ArrowDown'); h.result({ loading: true });
  assert.equal(h.byRole('option').length, 0);
  assert.equal(h.byRole('listbox')[0].props['aria-busy'], true);
  assert.match(text(h.byRole('status')[0]), /Buscando proveedores/);
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  h.key('Enter');
  assert.equal(h.changes.length, 0);
});

test('an obsolete active option never points to a missing DOM option', () => {
  const h = comboboxHarness();
  h.focus(); h.key('ArrowDown');
  h.result({ suppliers: [options[1]] });
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  h.key('Enter');
  assert.equal(h.changes.length, 0);
  h.key('ArrowDown'); h.key('Enter');
  assert.deepEqual(h.changes, [options[1]]);
});

test('load more and retry invoke their distinct server actions with explicit busy/error states', () => {
  const h = comboboxHarness();
  h.focus(); h.result({ hasMore: true });
  const more = descendants(h.tree).find(node => node.type === 'button' && node.props.onClick && /Cargar/.test(text(node)));
  assert.equal(more.props.disabled, false);
  more.props.onClick(); assert.equal(h.more, 1);
  h.result({ loadingMore: true });
  assert.equal(h.byRole('listbox')[0].props['aria-busy'], true);
  assert.equal(descendants(h.tree).find(node => node.type === 'button' && node.props.disabled).props.disabled, true);
  assert.equal(h.byRole('option').length, 2);
  h.result({ loadingMore: false, error: 'No se pudo cargar la pagina' });
  assert.equal(text(h.byRole('alert')[0]), 'No se pudo cargar la pagina');
  h.button('Reintentar').props.onClick();
  assert.equal(h.retries, 1);
  assert.equal(h.more, 1);
});

test('pointer selection preserves input focus and closes the popup', () => {
  const h = comboboxHarness(); h.focus();
  const option = h.byRole('option')[1];
  let prevented = false;
  option.props.onMouseDown({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  option.props.onClick(); h.render();
  assert.deepEqual(h.changes, [options[1]]);
  assert.equal(h.input().props.value, options[1].provider);
  assert.equal(h.input().props['aria-expanded'], false);
});

test('blur within the dropdown keeps it open while outside focus and dismissal close it', () => {
  const h = comboboxHarness(); h.focus();
  h.blur('inside'); assert.equal(h.input().props['aria-expanded'], true);
  assert.equal(h.dismissal.enabled, true);
  assert.equal(h.dismissal.escapeKey, false);
  h.dismissal.onDismiss(); h.render();
  assert.equal(h.input().props['aria-expanded'], false);
  h.focus(); h.blur();
  assert.equal(h.input().props['aria-expanded'], false);
});

test('IME composition does not move or select options and ordinary Tab remains native', () => {
  const h = comboboxHarness(); h.focus();
  assert.equal(h.key('ArrowDown', true).prevented, false);
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  h.key('ArrowDown');
  assert.equal(h.key('Enter', true).prevented, false);
  assert.equal(h.changes.length, 0);
  assert.equal(h.key('Tab').prevented, false);
});

const draft = () => ({ name: 'Producto', brand: 'Marca', category: '1', gender: 'UNISEX',
  variants: [{ id: 'variant-id', size: 'M', color: 'BLACK', quantity: '2', unitCost: '5' }] });
const restockDraft = () => ({ search: 'Producto existente', selectedProductId: 'inventory-id',
  sizes: [{ id: 'inventory-detail', size: 'M', color: 'BLACK', quantity: '3', unitCost: '4', isNew: false }] });
const historical = () => ({ id: 'purchase-id', date: '2026-12-01', reference: 'CP-1',
  supplierId: 'historical-supplier', supplierName: 'Proveedor historico S.A.',
  product: { id: 'product-id', sku: 'SKU-1', ...draft() },
  existingInvoice: { name: 'factura.pdf', mimeType: 'application/pdf', url: 'https://example.test/factura.pdf' } });

// Keep the actual PurchaseForm state and mutation callbacks. Presentation children,
// schema validation (tested separately) and network services are isolated stubs.
function purchaseFormHarness(props = {}) {
  const hooks = stateHooks(), calls = [], components = {};
  const component = name => components[name] ??= function Placeholder() {};
  const valid = { safeParse: value => ({ success: true, data: value }) };
  const services = {};
  for (const name of ['createNewProductPurchase', 'createRestockPurchase', 'updatePurchase']) {
    services[name] = async (...args) => { calls.push({ name, args }); return { reference: 'CP-SAVED' }; };
  }
  services.uploadPurchaseInvoice = async () => ({ invoiceUrl: 'https://example.test/invoice.pdf' });
  const { getPurchaseChanges } = load('src/features/compras/utils/getPurchaseChanges.ts');
  const imports = {
    react: hooks.react,
    'lucide-react': { CalendarDays: 'CalendarDays', ChevronLeft: 'ChevronLeft' },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    '../../schemas/purchaseForm.schema': { invoiceSchema: valid, editPurchaseSchema: valid, newProductSchema: valid, restockSchema: valid },
    './NewProductForm': { NewProductForm: component('NewProductForm'), createInitialNewProductDraft: draft },
    './RestockProductForm': { RestockProductForm: component('RestockProductForm'), INITIAL_RESTOCK_DRAFT: restockDraft(), createInitialRestockDraft: restockDraft },
    '../../utils/getPurchaseChanges': { getPurchaseChanges },
    '../../services/purchases.service': services,
    '@/features/categorias/hooks/usePurchaseCategories': { usePurchaseCategories: () => ({ categories: [], loading: false, error: null, refresh() {} }) },
  };
  for (const name of ['AddedProductsTable', 'FileUploadInput', 'IncomeDetailsPanel', 'PurchaseSuccessModal', 'Tabs', 'SupplierCombobox']) {
    imports['./' + name] = { [name]: component(name) };
  }
  for (const name of ['DeletePurchaseConfirmModal', 'DeletePurchaseSuccessModal']) imports['../' + name] = { [name]: component(name) };
  const { PurchaseForm } = load('src/features/compras/components/form/PurchaseForm.tsx', imports);
  let tree;
  const render = () => { hooks.reset(); tree = PurchaseForm(props); return tree; };
  const child = name => descendants(tree).find(node => node.type === components[name]);
  const button = label => descendants(tree).find(node => node.type === 'button' && text(node) === label);
  render();
  return { render, child, button, calls };
}

test('edit form preloads the historical supplier id and name without any supplier list lookup', async () => {
  const h = purchaseFormHarness({ mode: 'edit', initialData: historical() });
  assert.equal(h.child('SupplierCombobox').props.value, 'historical-supplier');
  assert.equal(h.child('SupplierCombobox').props.selectedLabel, 'Proveedor historico S.A.');
  assert.equal(h.child('SupplierCombobox').props.joined, true);
  assert.equal(h.button('Guardar cambios').props.disabled, true);
  h.child('SupplierCombobox').props.onChange(options[1]); h.render();
  assert.equal(h.child('SupplierCombobox').props.value, options[1].id);
  assert.equal(h.child('SupplierCombobox').props.selectedLabel, options[1].provider);
  assert.equal(h.button('Guardar cambios').props.disabled, false);
  await h.button('Guardar cambios').props.onClick();
  assert.equal(h.calls[0].name, 'updatePurchase');
  assert.equal(h.calls[0].args[0], 'purchase-id');
  assert.equal(h.calls[0].args[1].supplierId, options[1].id);
});

test('new-product purchase sends the selected supplierId in the existing create payload', async () => {
  const h = purchaseFormHarness();
  h.child('SupplierCombobox').props.onChange(options[0]);
  h.child('FileUploadInput').props.onFileChange({ name: 'invoice.pdf' }); h.render();
  const add = descendants(h.render()).find(node => node.type === 'button' && /producto$/.test(text(node)));
  assert.equal(add.props.disabled, false);
  await add.props.onClick(); h.render();
  assert.equal(h.child('AddedProductsTable').props.products.length, 1);
  await h.child('AddedProductsTable').props.onRegister();
  assert.equal(h.calls[0].name, 'createNewProductPurchase');
  assert.equal(h.calls[0].args[0].supplierId, options[0].id);
});

test('restocking updates the supplier id and display name then retains supplierId in its existing payload', async () => {
  const h = purchaseFormHarness();
  h.child('Tabs').props.onValueChange('restock-product'); h.render();
  h.child('RestockProductForm').props.onSupplierChange('inventory-supplier', 'Proveedor de inventario');
  h.child('FileUploadInput').props.onFileChange({ name: 'invoice.pdf' }); h.render();
  assert.equal(h.child('SupplierCombobox').props.value, 'inventory-supplier');
  assert.equal(h.child('SupplierCombobox').props.selectedLabel, 'Proveedor de inventario');
  const add = descendants(h.render()).find(node => node.type === 'button' && /producto$/.test(text(node)));
  await add.props.onClick(); h.render();
  await h.child('AddedProductsTable').props.onRegister();
  assert.equal(h.calls[0].name, 'createRestockPurchase');
  assert.equal(h.calls[0].args[0].supplierId, 'inventory-supplier');
  assert.equal(h.calls[0].args[0].inventoryId, 'inventory-id');
});
