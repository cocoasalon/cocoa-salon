import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSaleDate } from "../src/features/pedidos/constants/sales-date.ts";

test("la fecha de una venta se presenta en la zona horaria de El Salvador", () => {
  const utc = "2026-12-17T12:30:00.000Z";
  const offset = "2026-12-17T06:30:00.000-06:00";
  assert.equal(formatSaleDate(utc), formatSaleDate(offset));
  assert.match(formatSaleDate(utc), /6:30/);
  assert.doesNotMatch(formatSaleDate(utc), /12:30/);
});

test("una fecha inválida no rompe el listado ni el detalle", () => {
  assert.equal(formatSaleDate("invalid"), "No disponible");
});
