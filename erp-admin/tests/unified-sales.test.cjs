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

const apiResponseSource = compile("src/lib/api-response.ts");
const ordersSource = compile("src/features/pedidos/services/orders.service.ts");
const plain = (value) => JSON.parse(JSON.stringify(value));
const orderId = "a2587fd3-a5d4-4d25-8b71-17760534487d";
const saleId = "3f75ac01-e957-4dda-b7d4-c423e514d12f";

function loadOrders(responseFactory) {
  const apiResponseExports = {};
  vm.runInNewContext(apiResponseSource, { exports: apiResponseExports });
  const exports = {};
  const calls = [];
  vm.runInNewContext(ordersSource, {
    exports,
    require(specifier) {
      assert.equal(specifier, "@/lib/api-response");
      return apiResponseExports;
    },
    async fetch(url, init) {
      calls.push({ url, init });
      return responseFactory(url, init);
    },
  });
  return { ...exports, calls };
}

test("listOrders forwards combined filters and abort signal, preserving channel identities", async () => {
  const items = [
    { id: orderId, uniqueKey: `ECOMMERCE:${orderId}`, reference: "PED001", channel: "ECOMMERCE", customerEmail: "guest@example.test", total: "45.00" },
    { id: saleId, uniqueKey: `POS:${saleId}`, reference: "POS001", channel: "POS", customerEmail: null, total: "45.00" },
    { id: "registered", uniqueKey: "ECOMMERCE:registered", reference: "PED002", channel: "ECOMMERCE", customerType: "REGISTERED", customerEmail: "customer@example.test", total: "20.00" },
  ];
  const meta = { page: 2, limit: 20, total: 23, totalPages: 2 };
  const summary = { totalCount: 23, ecommerceCount: 20, posCount: 3, totalAmount: "65.00", deliveredCount: 2, cancelledCount: 1, pendingCount: 20 };
  const service = loadOrders(() => Response.json({ success: true, data: { items, meta, summary } }));
  const params = new URLSearchParams({ search: "Ana López", channel: "ECOMMERCE", deliveryType: "HOME_DELIVERY", status: "PENDING", page: "2", limit: "20" });
  const controller = new AbortController();

  const result = await service.listOrders(params, controller.signal);

  assert.equal(service.calls[0].url, `/api/orders?${params.toString()}`);
  assert.equal(service.calls[0].init.signal, controller.signal);
  assert.equal(service.calls[0].init.cache, "no-store");
  assert.deepEqual(plain(result.meta), meta);
  assert.deepEqual(plain(result.summary), summary);
  assert.deepEqual(Array.from(result.items, (item) => item.orderNumber), ["PED001", "POS001", "PED002"]);
  assert.deepEqual(Array.from(result.items, (item) => item.uniqueKey), items.map((item) => item.uniqueKey));
  assert.deepEqual(Array.from(result.items, (item) => item.channel), ["ECOMMERCE", "POS", "ECOMMERCE"]);
  assert.equal(result.items[0].customerType, undefined, "an email must not imply a registered account");
  assert.equal(result.items[1].customerType, undefined);
  assert.equal(result.items[2].customerType, "REGISTERED");
});

test("POS detail preserves discounted line subtotals and every actual payment", async () => {
  const payments = [
    { id: "cash", paymentMethod: "CASH", amount: "20.00", status: "COMPLETED", amountReceived: "25.00", changeAmount: "5.00" },
    { id: "card", paymentMethod: "CARD", amount: "25.00", status: "COMPLETED", referenceNumber: "REF001", cardLastFour: "4242", cardBrand: "VISA" },
  ];
  const sale = {
    id: saleId, uniqueKey: `POS:${saleId}`, reference: "POS001", channel: "POS",
    createdAt: "2026-12-17T12:30:00.000Z", status: "Entregado", deliveryType: "No aplica",
    paymentMethod: "CASH", subtotal: "50.00", discountTotal: "5.00", total: "45.00",
    details: [{ id: "line", itemName: "Producto Cocoa", sku: "COCOA001", unitPrice: "25.00", quantity: 2, subtotal: "45.00" }],
    payments,
  };
  const service = loadOrders(() => Response.json({ success: true, data: sale }));

  const result = await service.getOrder(sale.uniqueKey);

  assert.equal(service.calls[0].url, `/api/orders/${encodeURIComponent(sale.uniqueKey)}`);
  assert.equal(service.calls[0].init.cache, "no-store");
  assert.equal(result.uniqueKey, sale.uniqueKey);
  assert.equal(result.orderNumber, sale.reference);
  assert.equal(result.channel, "POS");
  assert.equal(result.status, "Entregado");
  assert.equal(result.totalAmount, "45.00");
  assert.equal(result.subtotal, "50.00");
  assert.equal(result.discountTotal, "5.00");
  assert.equal(result.items[0].quantity, 2);
  assert.equal(result.items[0].unitPrice, 25);
  assert.equal(result.items[0].subtotal, 45);
  assert.equal(result.items[0].product.commercialName, "Producto Cocoa");
  assert.deepEqual(plain(result.payments), payments);
  assert.equal(result.canCancel, false);
});

test("ECOMMERCE detail retains the existing backend detail without POS conversion", async () => {
  const detail = {
    id: orderId, uniqueKey: `ECOMMERCE:${orderId}`, orderNumber: "PED001", channel: "ECOMMERCE",
    customerType: "GUEST", buyer: { fullName: "Ana López", email: "ana@example.test" },
    items: [{ id: "line", quantity: 1, unitPrice: 45, subtotal: 45, product: { commercialName: "Producto Cocoa" } }],
    payment: { method: "PAY_AT_STORE", status: "PENDING", amount: "45.00" }, canCancel: true,
  };
  const service = loadOrders(() => Response.json({ success: true, data: detail }));

  assert.deepEqual(plain(await service.getOrder(detail.uniqueKey)), detail);
  assert.equal(service.calls[0].url, `/api/orders/${encodeURIComponent(detail.uniqueKey)}`);
});

test("ECOMMERCE UUID detail retains its unified identity when the authenticated endpoint returns the base detail", async () => {
  const detail = { id: orderId, orderNumber: "PED001", canCancel: false };
  const service = loadOrders(() => Response.json({ success: true, data: detail }));
  const result = await service.getOrder(`ECOMMERCE:${orderId}`);
  assert.equal(result.uniqueKey, `ECOMMERCE:${orderId}`);
  assert.equal(result.channel, "ECOMMERCE");
  assert.equal(result.canCancel, false);
});

test("POS detail preserves the actual customer instead of replacing it with a counter customer", async () => {
  const sale = {
    id: saleId, uniqueKey: `POS:${saleId}`, reference: "POS002", channel: "POS",
    customerId: "customer-id", customerName: "Ana López", customerEmail: "ana@example.test",
    customer: { fullName: "Ana López", email: "ana@example.test", phone: "22223333", dui: null, createdAt: "2026-12-01T12:00:00.000Z" },
    createdAt: "2026-12-17T12:30:00.000Z", status: "Entregado", deliveryType: "No aplica",
    paymentMethod: "CASH", subtotal: "10.00", discountTotal: "0.00", total: "10.00", details: [],
  };
  const service = loadOrders(() => Response.json({ success: true, data: sale }));
  const result = await service.getOrder(sale.uniqueKey);
  assert.equal(result.customerId, "customer-id");
  assert.equal(result.customerName, "Ana López");
  assert.equal(result.customerEmail, "ana@example.test");
  assert.deepEqual(plain(result.buyer), { fullName: "Ana López", email: "ana@example.test", phone: "22223333", dui: null, registeredAt: sale.customer.createdAt });
});

test("order requests surface structured, legacy and non-JSON API errors", async () => {
  const scenarios = [
    { response: () => Response.json({ error: { message: "Sin permiso" } }, { status: 403 }), message: "Sin permiso" },
    { response: () => Response.json({ message: "Pedido no encontrado" }, { status: 404 }), message: "Pedido no encontrado" },
    { response: () => new Response("unavailable", { status: 503 }), message: "No se pudo completar la solicitud (HTTP 503)." },
  ];
  for (const scenario of scenarios) {
    const service = loadOrders(scenario.response);
    await assert.rejects(service.getOrder("PED001"), (error) => error.message === scenario.message);
    await assert.rejects(service.listOrders(new URLSearchParams()), (error) => error.message === scenario.message);
  }
});

test("cancellation rejects references and empty reasons before requesting the API", async () => {
  const service = loadOrders(() => { throw new Error("unexpected request"); });
  await assert.rejects(service.cancelOrder("PED001", "Solicitado por el cliente"), /No se pudo identificar/);
  await assert.rejects(service.cancelOrder(orderId, " \t\n "), /Indica el motivo/);
  assert.equal(service.calls.length, 0);
});

test("cancellation sends the actual UUID and trimmed reason and surfaces concurrent rejection", async () => {
  const service = loadOrders(() => Response.json({ success: true }));
  await service.cancelOrder(orderId, "  Solicitado por el cliente  ");
  assert.equal(service.calls[0].url, `/api/orders/cancellation/${orderId}`);
  assert.equal(service.calls[0].init.method, "PATCH");
  assert.deepEqual(plain(service.calls[0].init.headers), { "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(service.calls[0].init.body), { status: "CANCELLED", notes: "Solicitado por el cliente" });

  const rejected = loadOrders(() => Response.json({ error: { message: "El pedido ya fue entregado" } }, { status: 409 }));
  await assert.rejects(rejected.cancelOrder(orderId, "Solicitado por el cliente"), /El pedido ya fue entregado/);
});
