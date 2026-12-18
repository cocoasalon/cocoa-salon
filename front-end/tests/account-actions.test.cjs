const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function compile(relativePath) {
  return ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
}

const sources = {
  client: compile("src/lib/api-client.ts"),
  profile: compile("src/services/profile/profile.service.ts"),
  orders: compile("src/services/orders/orders.service.ts"),
};
const baseUrl = "https://api.cocoa.test/api/v1";
const orderId = "123e4567-e89b-42d3-a456-426614174000";
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Exercise the real services and API client; only session storage and HTTP are replaced. */
function harness({ token = "customer-token", respond = () => Response.json({ success: true, data: {} }) } = {}) {
  const requests = [];
  const clearedSessions = [];
  const session = {
    AUTH_SESSION_CHANGED_EVENT: "auth-session-changed",
    readAccessToken: () => token,
    clearAuthSession: (expectedToken) => { clearedSessions.push(expectedToken); token = null; },
    saveRefreshedAccessToken: () => assert.fail("Unexpected token refresh"),
  };
  function load(source, dependencies) {
    const exports = {};
    vm.runInNewContext(source, {
      exports, Error, Headers, URLSearchParams, AbortController,
      require(specifier) {
        assert.ok(Object.hasOwn(dependencies, specifier), `Unexpected import: ${specifier}`);
        return dependencies[specifier];
      },
      fetch: async (url, options) => {
        requests.push({ url, options });
        return respond(url, options);
      },
    });
    return exports;
  }
  const client = load(sources.client, {
    "@/lib/auth-session": session,
    "@/config/api": { API_BASE_URL: baseUrl },
  });
  const imports = { "@/lib/api-client": client, "@/lib/auth-session": session };
  return {
    profile: load(sources.profile, imports),
    orders: load(sources.orders, imports),
    ApiRequestError: client.ApiRequestError,
    requests,
    clearedSessions,
    get token() { return token; },
  };
}

test("consulta los pedidos pendientes con autenticacion y sin cache", async () => {
  const summary = { hasPendingOrders: true, pendingOrdersCount: 2 };
  const h = harness({ respond: () => Response.json({ success: true, data: summary }) });

  assert.deepEqual(plain(await h.profile.getPendingOrdersForDeletion()), summary);
  assert.equal(h.requests.length, 1);
  const { url, options } = h.requests[0];
  assert.equal(url, `${baseUrl}/customers/me/pending-orders`);
  assert.equal(options.method, "GET");
  assert.equal(options.cache, "no-store");
  assert.equal(options.headers.get("Authorization"), "Bearer customer-token");
  assert.equal(options.credentials, "include");
  assert.equal(options.body, undefined);
});

for (const confirmation of [false, true]) {
  test(`DELETE de cuenta envia contrasena y confirmacion ${confirmation} en el cuerpo`, async () => {
    const h = harness();
    const password = "  Clave privada + / ?  ";

    await h.profile.deleteCustomerAccount(password, confirmation);

    assert.equal(h.requests.length, 1);
    const { url, options } = h.requests[0];
    assert.equal(url, `${baseUrl}/customers/me`);
    assert.equal(options.method, "DELETE");
    assert.equal(options.headers.get("Authorization"), "Bearer customer-token");
    assert.deepEqual(JSON.parse(options.body), { password, confirmWithPendingOrders: confirmation });
    assert.equal(h.clearedSessions.length, 0);
  });
}

const protectedActions = {
  "consulta de pendientes": (h) => h.profile.getPendingOrdersForDeletion(),
  "baja de cuenta": (h) => h.profile.deleteCustomerAccount("password", true),
  "cancelacion de pedido": (h) => h.orders.cancelCustomerOrder(orderId, "Solicitud del cliente"),
};
for (const [name, action] of Object.entries(protectedActions)) {
  test(`${name} sin token rechaza sin hacer HTTP`, async () => {
    const h = harness({ token: null });

    await assert.rejects(action(h), (error) => {
      assert.ok(error instanceof h.ApiRequestError);
      assert.equal(error.status, 401);
      return true;
    });
    assert.equal(h.requests.length, 0);
  });
}

test("contrasena incorrecta propaga el codigo de API y conserva la sesion", async () => {
  const message = "La contrasena actual es incorrecta";
  const h = harness({
    respond: () => Response.json({ success: false, error: { code: "INVALID_CURRENT_PASSWORD", message } }, { status: 401 }),
  });

  await assert.rejects(h.profile.deleteCustomerAccount("incorrecta", false), (error) => {
    assert.ok(error instanceof h.ApiRequestError);
    assert.equal(error.status, 401);
    assert.equal(error.code, "INVALID_CURRENT_PASSWORD");
    assert.equal(error.message, message);
    return true;
  });
  assert.equal(h.requests.length, 1);
  assert.equal(h.token, "customer-token");
  assert.equal(h.clearedSessions.length, 0);
});

test("error al consultar pendientes se propaga y no altera la sesion", async () => {
  const h = harness({
    respond: () => Response.json({ success: false, error: { code: "FORBIDDEN", message: "Sin permiso" } }, { status: 403 }),
  });

  await assert.rejects(h.profile.getPendingOrdersForDeletion(), (error) => {
    assert.ok(error instanceof h.ApiRequestError);
    assert.equal(error.code, "FORBIDDEN");
    assert.equal(error.message, "Sin permiso");
    return true;
  });
  assert.equal(h.token, "customer-token");
  assert.equal(h.clearedSessions.length, 0);
});

test("cancelacion rechaza referencias visibles, UUID invalidos y motivos vacios antes de HTTP", async () => {
  const h = harness();
  for (const invalidId of ["PED001", "invalid", orderId.replace("42d3", "12d3")]) {
    await assert.rejects(h.orders.cancelCustomerOrder(invalidId, "Motivo"), /identificar el pedido/);
  }
  for (const notes of ["", "  \n\t"]) {
    await assert.rejects(h.orders.cancelCustomerOrder(orderId, notes), /motivo de cancelaci/);
  }
  assert.equal(h.requests.length, 0);
});

test("cancelacion usa UUID y envia CANCELLED con motivo recortado", async () => {
  const h = harness();

  await h.orders.cancelCustomerOrder(orderId, "  Solicitud del cliente  ");

  assert.equal(h.requests.length, 1);
  const { url, options } = h.requests[0];
  assert.equal(url, `${baseUrl}/orders/${orderId}/status`);
  assert.equal(options.method, "PATCH");
  assert.equal(options.headers.get("Authorization"), "Bearer customer-token");
  assert.deepEqual(JSON.parse(options.body), { status: "CANCELLED", notes: "Solicitud del cliente" });
});

function accountDeletionHarness(respond) {
  const effects = [];
  const requests = [];
  const states = ["confirmation", { hasPendingOrders: false, pendingOrdersCount: 0 }, false, false, true, "qa-test-password", null];
  let stateIndex = 0;
  let refIndex = 0;
  const exports = {};
  const dependencies = {
    react: {
      useRef: (initial) => ({ current: refIndex++ === 0 ? { close: () => effects.push("dialog:close") } : initial }),
      useState: () => {
        const index = stateIndex++;
        return [states[index], (value) => { states[index] = value; }];
      },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react": { TriangleAlert: "svg" },
    "@/lib/auth-session": { clearAuthSession: () => effects.push("session:clear") },
    "@/services/profile/profile.service": {
      deleteCustomerAccount: (...args) => { requests.push(args); return respond(...args); },
      getPendingOrdersForDeletion: () => assert.fail("Unexpected pending-orders request"),
    },
  };
  vm.runInNewContext(compile("src/components/account/AccountDeletionSection.tsx"), {
    exports,
    Error,
    window: { location: { replace: (destination) => effects.push(`location:${destination}`) } },
    require(specifier) {
      assert.ok(Object.hasOwn(dependencies, specifier), `Unexpected import: ${specifier}`);
      return dependencies[specifier];
    },
  });
  function descendants(node) {
    if (Array.isArray(node)) return node.flatMap(descendants);
    if (!node || typeof node !== "object") return [];
    return [node, ...descendants(node.props?.children)];
  }
  const submit = descendants(exports.default()).find((node) => node.type === "button" && node.props.children === "Eliminar definitivamente");
  assert.ok(submit, "Expected final confirmation button");
  return { click: submit.props.onClick, effects, requests, states };
}

test("baja confirmada espera a la API, bloquea duplicados y navega al inicio con una recarga completa", async () => {
  let complete;
  const h = accountDeletionHarness(() => new Promise((resolve) => { complete = resolve; }));
  h.click();
  h.click();
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.requests[0], ["qa-test-password", false]);
  assert.deepEqual(h.effects, []);
  complete();
  await new Promise(setImmediate);
  assert.deepEqual(h.effects, ["dialog:close", "session:clear", "location:/"]);
});

test("fallo de baja conserva la sesion y el dialogo, muestra el error y permite reintentar", async () => {
  const h = accountDeletionHarness(async () => { throw new Error("No se pudo eliminar la cuenta"); });
  h.click();
  await new Promise(setImmediate);
  assert.deepEqual(h.effects, []);
  assert.equal(h.states[6], "No se pudo eliminar la cuenta");
  h.click();
  await new Promise(setImmediate);
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.effects, []);
});

test("rechazo concurrente de cancelacion conserva el error del servidor y la sesion", async () => {
  const h = harness({
    respond: () => Response.json({ success: false, error: { code: "CANNOT_CANCEL_TERMINAL_ORDER", message: "El pedido ya fue entregado" } }, { status: 409 }),
  });

  await assert.rejects(h.orders.cancelCustomerOrder(orderId, "Solicitud del cliente"), (error) => {
    assert.ok(error instanceof h.ApiRequestError);
    assert.equal(error.status, 409);
    assert.equal(error.code, "CANNOT_CANCEL_TERMINAL_ORDER");
    assert.equal(error.message, "El pedido ya fue entregado");
    return true;
  });
  assert.equal(h.requests.length, 1);
  assert.equal(h.token, "customer-token");
  assert.equal(h.clearedSessions.length, 0);
});
