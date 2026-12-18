import assert from "node:assert/strict";
import { test } from "node:test";
import { createSupplierSchema, supplierSchema } from "../src/features/proveedores/schemas/supplierSchema.ts";
import { buildProveedorPayload } from "../src/features/proveedores/services/proveedor-payload.ts";

const supplier = {
  companyName: "Empresa Café", contactName: "Ana López", phone: "22223333",
  email: "contacto@example.com", address: "Calle Central",
  nrc: "", taxpayerType: "", nit: "", economicActivity: "",
};

test("permite guardar sin datos fiscales y enviarlos como null para limpiarlos", () => {
  const parsed = supplierSchema.parse(supplier);
  const payload = buildProveedorPayload(parsed);
  for (const field of ["nrc", "taxpayerType", "nit", "economicActivity"]) assert.equal(payload[field], null);
  assert.equal(payload.phone, "+50322223333");
});

test("valida los formatos fiscales entregados por backend", () => {
  assert.equal(supplierSchema.safeParse({ ...supplier, nrc: "123456-7", taxpayerType: "OTRO", nit: "0614-123456-101-2", economicActivity: "Comercio" }).success, true);
  for (const fields of [{ nrc: "ABC" }, { nit: "123" }, { taxpayerType: "INVALIDO" }, { economicActivity: "A".repeat(151) }]) {
    assert.equal(supplierSchema.safeParse({ ...supplier, ...fields }).success, false);
  }
});

test("conserva el nombre histórico solo cuando no se modifica", () => {
  const schema = createSupplierSchema({ companyName: "Julia (carteras)" });
  assert.equal(schema.safeParse({ ...supplier, companyName: "Julia (carteras)" }).success, true);
  assert.equal(schema.safeParse({ ...supplier, companyName: "Julia (carteras) 2" }).success, false);
});

test("omite nombres históricos sin cambios en PATCH y conserva los nombres modificados", () => {
  const original = { companyName: "Julia (carteras)", contactName: "Ana-López" };
  const schema = createSupplierSchema(original);
  const payload = buildProveedorPayload(schema.parse({ ...supplier, ...original }), original);
  assert.equal(Object.hasOwn(payload, "name"), false);
  assert.equal(Object.hasOwn(payload, "contactName"), false);
  assert.equal(payload.nrc, null);
  const modified = buildProveedorPayload(schema.parse({ ...supplier, companyName: "Empresa Nueva" }), original);
  assert.equal(modified.name, "Empresa Nueva");
  assert.equal(modified.contactName, supplier.contactName);
});

test("exige al menos dos caracteres en contacto según el contrato de backend", () => {
  assert.equal(supplierSchema.safeParse({ ...supplier, contactName: "A" }).success, false);
  assert.equal(supplierSchema.safeParse({ ...supplier, contactName: "Áñ" }).success, true);
});
