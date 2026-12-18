const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(relativePath, imports = {}) {
  const exports = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  vm.runInNewContext(source, {
    exports,
    URLSearchParams,
    require(specifier) {
      if (Object.hasOwn(imports, specifier)) return imports[specifier];
      if (specifier === "zod") return require("zod");
      throw new Error(`Unexpected import: ${specifier}`);
    },
  });
  return exports;
}

const { supplierSchema, createSupplierSchema } = load(
  "src/features/proveedores/schemas/supplierSchema.ts",
);
const { buildProveedorPayload } = load(
  "src/features/proveedores/services/proveedor-payload.ts",
);
const valid = () => ({
  companyName: "Comercial N\u00fa\u00f1ez",
  contactName: "Ana L\u00f3pez",
  phone: "75943334",
  email: "contacto@empresa.com",
  address: "Calle Central 12, San Salvador",
  nrc: "", taxpayerType: "", nit: "", economicActivity: "",
});
const plain = (value) => JSON.parse(JSON.stringify(value));

function assertInvalidField(schema, data, field) {
  const result = schema.safeParse(data);
  assert.equal(result.success, false, `${field} should be invalid`);
  assert.ok(result.error.issues.some((issue) => issue.path[0] === field));
}

test("requires all five general and contact fields, rejecting blanks", () => {
  for (const field of ["companyName", "contactName", "phone", "email", "address"]) {
    for (const value of [undefined, "", "   ", "\t\n"]) {
      assertInvalidField(supplierSchema, { ...valid(), [field]: value }, field);
    }
  }
});

test("trims text fields before validation and payload construction", () => {
  const padded = Object.fromEntries(
    Object.entries(valid()).map(([field, value]) => [field, field === "taxpayerType" ? value : `  ${value}  `]),
  );
  assert.deepEqual(plain(supplierSchema.parse(padded)), valid());
  assert.deepEqual(plain(buildProveedorPayload(padded)), {
    name: valid().companyName,
    contactName: valid().contactName,
    phone: "+50375943334",
    email: valid().email,
    address: valid().address,
    nrc: null, taxpayerType: null, nit: null, economicActivity: null,
  });
});

test("accepts letters, accents and enye while rejecting numbers and symbols in new names", () => {
  assert.equal(supplierSchema.safeParse(valid()).success, true);
  assert.equal(supplierSchema.safeParse({
    ...valid(), companyName: "Distribuidora Mu\u006e\u0303oz", contactName: "Mar\u00eda Jos\u00e9",
  }).success, true);
  for (const field of ["companyName", "contactName"]) {
    for (const value of ["Empresa 123", "Empresa S.A.", "Ana-Mar\u00eda", "Ana & Hijos", "Ana\nMar\u00eda"]) {
      assertInvalidField(supplierSchema, { ...valid(), [field]: value }, field);
    }
  }
  assertInvalidField(supplierSchema, { ...valid(), companyName: "A" }, "companyName");
});

test("enforces 150 character names and email, and 100 character addresses", () => {
  const emailAtLimit = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(17)}.com`;
  assert.equal(emailAtLimit.length, 150);
  const values = {
    ...valid(), companyName: "A".repeat(150), contactName: "B".repeat(150),
    email: emailAtLimit, address: "C".repeat(100),
  };
  assert.equal(supplierSchema.safeParse(values).success, true);
  for (const field of ["companyName", "contactName", "address"]) {
    assertInvalidField(supplierSchema, { ...values, [field]: `${values[field]}X` }, field);
  }
  assertInvalidField(supplierSchema, {
    ...values, email: emailAtLimit.replace(".com", "c.com"),
  }, "email");
  assertInvalidField(supplierSchema, { ...valid(), email: "correo-invalido" }, "email");
});

test("requires exactly eight phone digits without truncating invalid numbers", () => {
  for (const phone of ["7594333", "759433345", "50375943334", "+50375943334", "7594-3334", "7594a3334"]) {
    assertInvalidField(supplierSchema, { ...valid(), phone }, "phone");
  }
  assert.equal(supplierSchema.safeParse(valid()).success, true);
});

test("preserves unchanged legacy commercial names but validates edited names", () => {
  const legacy = {
    companyName: "  La Belleza S.A. 2020  ",
    contactName: "  Ana-Mar\u00eda  ",
  };
  const schema = createSupplierSchema(legacy);
  const values = { ...valid(), ...legacy };
  const parsed = schema.parse(values);
  assert.equal(parsed.companyName, legacy.companyName.trim());
  assert.equal(parsed.contactName, legacy.contactName.trim());
  assertInvalidField(supplierSchema, values, "companyName");
  assertInvalidField(schema, { ...values, companyName: "La Belleza S.A. 2021" }, "companyName");
  assertInvalidField(schema, { ...values, contactName: "Ana-Mar\u00eda P\u00e9rez" }, "contactName");
  assert.equal(schema.safeParse({
    ...values, companyName: "Belleza Nueva", contactName: "Ana Mar\u00eda",
  }).success, true);
});

test("builds supported supplier and fiscal fields and prefixes the local phone once", () => {
  const payload = buildProveedorPayload({
    ...valid(), nrc: "123456-7", nit: "0614-123456-101-2", taxpayerType: "GRAN_CONTRIBUYENTE", economicActivity: "Belleza",
  });
  assert.deepEqual(plain(payload), {
    name: valid().companyName,
    contactName: valid().contactName,
    phone: "+50375943334",
    email: valid().email,
    address: valid().address,
    nrc: "123456-7", nit: "0614-123456-101-2", taxpayerType: "GRAN_CONTRIBUYENTE", economicActivity: "Belleza",
  });
});

test("maps full supplier contact data and legacy null fields for editing", async () => {
  const meta = { total: 2, page: 1, limit: 10, totalPages: 1 };
  const suppliers = [
    {
      id: "current", name: "Comercial N\u00fa\u00f1ez", contactName: "Ana L\u00f3pez",
      phone: "+50375943334", email: "contacto@empresa.com", address: "Calle Central",
      nrc: "123456-7", taxpayerType: "OTRO", nit: "06141234561012", economicActivity: "Belleza",
    },
    { id: "legacy", name: "Proveedor S.A.", contactName: null, phone: null, email: null, address: null,
      nrc: null, taxpayerType: null, nit: null, economicActivity: null },
  ];
  const { unwrapApiSuccess } = load("src/lib/api-response.ts");
  const calls = [];
  const { getProveedores } = load("src/features/proveedores/services/getProveedores.ts", {
    "@/features/proveedores/services/proveedor-api": {
      isRecord: (value) => typeof value === "object" && value !== null,
      requestProveedores: async (url, init) => {
        calls.push({ url, init });
        return { body: { success: true, data: { data: suppliers, meta } } };
      },
    },
    "@/lib/api-response": { unwrapApiSuccess },
  });
  const result = await getProveedores({ search: "Cocoa", page: 1, limit: 10 });

  assert.deepEqual(plain(result), {
    data: [
      {
        id: "current", provider: "Comercial N\u00fa\u00f1ez", contactName: "Ana L\u00f3pez",
        phone: "+50375943334", email: "contacto@empresa.com", address: "Calle Central",
        nrc: "123456-7", taxpayerType: "OTRO", nit: "06141234561012", economicActivity: "Belleza",
      },
      { id: "legacy", provider: "Proveedor S.A.", contactName: "", phone: "", email: "", address: "",
        nrc: "", taxpayerType: "", nit: "", economicActivity: "" },
    ],
    pagination: meta,
  });
  assert.equal(calls[0].url, "/api/proveedores?search=Cocoa&page=1&limit=10");
  assert.equal(calls[0].init.method, "GET");
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function descendants(element) {
  if (!element || typeof element !== "object") return [];
  return [element, ...[element.props?.children].flat(Infinity).flatMap(descendants)];
}

// Exercise the real page callbacks with deferred services; rendering and DOM focus
// are covered separately by the existing shared component tests and browser checks.
function supplierPageHarness(mutation, refresh) {
  const Placeholder = () => null;
  const slots = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useRef(initial) {
      const index = cursor++;
      return slots[index] ??= { current: initial };
    },
    useEffect() {},
  };
  const provider = { id: "supplier-id", provider: "Cocoa", ...valid() };
  const imports = {
    react,
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react": { Inbox: Placeholder, Pencil: Placeholder, Trash2: Placeholder, TriangleAlert: Placeholder },
    "next/image": { default: Placeholder },
    "@/hooks/useDebouncedCallback": { useDebouncedCallback: () => () => {} },
    "@/features/proveedores/hooks/useProveedores": { useProveedores: () => ({
      providers: [provider], pagination: { totalPages: 1 }, loading: false,
      error: null, isEmpty: false, isNoResults: false, refresh,
    }) },
    "@/features/proveedores/hooks/useCreateProveedor": { useCreateProveedor: () => ({ create: mutation, loading: false }) },
    "@/features/proveedores/hooks/useUpdateProveedor": { useUpdateProveedor: () => ({ update: mutation, loading: false }) },
    "@/features/proveedores/hooks/useDeleteProveedor": { useDeleteProveedor: () => ({ remove: async () => {}, loading: false }) },
    "@/components/ui/Modal": { Modal: Placeholder },
    "@/components/ui/SearchBar": { SearchBar: Placeholder },
    "@/components/ui/Table": { Table: Placeholder },
    "@/components/ui/Pagination": { Pagination: Placeholder },
    "./ProveedorForm": { ProveedorForm: Placeholder },
  };
  for (const component of ["ModuleHeader", "EmptyState", "ErrorState", "NoSearchResults", "LoadingState", "ModalSuccess"]) {
    imports[`@/components/ui/${component}`] = { default: Placeholder };
  }
  for (const asset of ["adver.png", "lupa.png"]) imports[`@/assets/images/${asset}`] = { default: {} };
  const { default: ProveedorPage } = load("src/features/proveedores/components/ProveedorPage.tsx", imports);
  const render = () => { cursor = 0; return ProveedorPage(); };
  return { render, provider };
}

for (const mode of ["create", "edit"]) {
  test(`${mode} keeps the modal open and prevents repeated requests until refresh completes`, async () => {
    const request = deferred(), reload = deferred(), refreshStarted = deferred();
    let requests = 0, refreshes = 0;
    const page = supplierPageHarness(
      () => { requests++; return request.promise; },
      () => { refreshes++; refreshStarted.resolve(); return reload.promise; },
    );
    let tree = page.render();
    if (mode === "create") {
      descendants(tree).find((node) => node.type === "button" && node.props.children === "Agregar proveedor").props.onClick();
    } else {
      descendants(tree).find((node) => node.props?.actions).props.actions[0].onClick(page.provider);
    }
    const title = mode === "create" ? "Agregar proveedor" : "Editar proveedor";
    const modal = () => descendants(page.render()).find((node) => node.props?.title === title);
    const form = modal().props.children;
    assert.equal(modal().props.isOpen, true);
    const pending = form.props.onSubmit(valid());
    modal().props.onClose();
    form.props.onCancel();
    await form.props.onSubmit(valid());
    assert.equal(requests, 1);
    assert.equal(modal().props.isOpen, true);

    request.resolve({ status: mode === "create" ? 201 : 200 });
    await refreshStarted.promise;
    assert.equal(refreshes, 1);
    modal().props.onClose();
    form.props.onCancel();
    await form.props.onSubmit(valid());
    assert.equal(requests, 1);
    assert.equal(modal().props.isOpen, true);

    reload.resolve();
    await pending;
    assert.equal(modal().props.isOpen, false);
  });
}
