"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

import ModuleHeader from "@/components/ui/ModuleHeader";
import { listOrders } from "@/features/pedidos/services/orders.service";
import type { AdminOrderListItem } from "@/features/pedidos/types/orders";

type CustomerFilter = "ALL" | "REGISTERED" | "GUEST";

const PAGE_SIZE = 5;
const API_PAGE_SIZE = 10;

function formatMoney(value: string): string {
  return new Intl.NumberFormat("es-SV", {
    style: "currency",
    currency: "USD",
  }).format(Number(value));
}

function localDate(value: string): string {
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("es-SV", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

export default function SalesPage() {
  const [orders, setOrders] = useState<AdminOrderListItem[]>([]);
  const [customerFilter, setCustomerFilter] = useState<CustomerFilter>("ALL");
  const [selectedDate, setSelectedDate] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSales = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const firstParams = new URLSearchParams({
        page: "1",
        limit: String(API_PAGE_SIZE),
      });

      const firstResult = await listOrders(firstParams);
      const remainingPages = Array.from(
        { length: Math.max(0, firstResult.meta.totalPages - 1) },
        (_, index) => index + 2,
      );

      const remainingResults = await Promise.all(
        remainingPages.map((currentPage) =>
          listOrders(
            new URLSearchParams({
              page: String(currentPage),
              limit: String(API_PAGE_SIZE),
            }),
          ),
        ),
      );

      setOrders([
        ...firstResult.items,
        ...remainingResults.flatMap((result) => result.items),
      ]);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "No se pudieron cargar las ventas.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      const matchesCustomer =
        customerFilter === "ALL" ||
        order.customerType === customerFilter;

      const matchesDate =
        !selectedDate || localDate(order.createdAt) === selectedDate;

      return matchesCustomer && matchesDate;
    });
  }, [orders, customerFilter, selectedDate]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visibleOrders = filteredOrders.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  function changeCustomerFilter(value: CustomerFilter) {
    setCustomerFilter(value);
    setPage(1);
  }

  function changeDate(value: string) {
    setSelectedDate(value);
    setPage(1);
  }

  return (
    <main className="space-y-6 pb-10 text-[#333232]">
      <ModuleHeader
        title="Ventas"
        description="Consulta las ventas y el registro de tus clientes."
      />

      <section className="overflow-hidden rounded-xl border border-slate-300 bg-white">
        <div className="flex flex-col gap-4 border-b border-slate-300 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-semibold">Tabla de venta</h2>

          <div className="flex flex-wrap items-center gap-3">
            <label className="sr-only" htmlFor="sales-customer-filter">
              Filtrar por estado
            </label>
            <select
              id="sales-customer-filter"
              value={customerFilter}
              onChange={(event) =>
                changeCustomerFilter(event.target.value as CustomerFilter)
              }
              className="h-10 rounded-lg border border-slate-400 bg-white px-3 text-sm text-[#4A4A4A]"
            >
              <option value="ALL">Filtrar por estado</option>
              <option value="REGISTERED">Registrado</option>
              <option value="GUEST">Sin registrar</option>
            </select>

            <label className="flex h-10 items-center gap-2 rounded-lg bg-slate-100 px-3">
              <CalendarDays size={19} aria-hidden="true" />
              <span className="sr-only">Filtrar por fecha</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(event) => changeDate(event.target.value)}
                aria-label="Filtrar ventas por fecha"
                className="w-[125px] bg-transparent text-sm outline-none"
              />
            </label>

            {selectedDate && (
              <button
                type="button"
                onClick={() => changeDate("")}
                className="text-sm text-brand-primary underline"
              >
                Limpiar fecha
              </button>
            )}
          </div>
        </div>

        {error ? (
          <div className="grid min-h-64 place-items-center p-8 text-center">
            <div>
              <p className="font-medium text-red-600">{error}</p>
              <button
                type="button"
                onClick={() => void loadSales()}
                className="mt-4 rounded-lg bg-brand-primary px-5 py-2 text-white"
              >
                Reintentar
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="grid min-h-64 place-items-center text-slate-500">
            Cargando ventas...
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="border-b border-slate-300 bg-[#F7F7F8] text-left text-[#555]">
                  <tr>
                    {[
                      "Nombre",
                      "Correo electrónico",
                      "Fecha del pedido",
                      "Total de pedidos",
                      "Estado",
                    ].map((heading) => (
                      <th key={heading} className="px-5 py-4 font-medium">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {visibleOrders.map((order) => (
                    <tr
                      key={order.id}
                      className="border-b border-slate-100 hover:bg-slate-50"
                    >
                      <td className="px-5 py-5">{order.customerName}</td>
                      <td className="px-5 py-5">
                        {order.customerEmail || "—"}
                      </td>
                      <td className="px-5 py-5">
                        {formatDate(order.createdAt)}
                      </td>
                      <td className="px-5 py-5">
                        {formatMoney(order.total)}
                      </td>
                      <td className="px-5 py-5">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className={`size-2.5 rounded-full ${
                              order.customerType === "REGISTERED"
                                ? "bg-green-500"
                                : "bg-slate-400"
                            }`}
                          />
                          {order.customerType === "REGISTERED"
                            ? "Registrado"
                            : "Sin registrar"}
                        </span>
                      </td>
                    </tr>
                  ))}

                  {visibleOrders.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="h-48 text-center text-slate-500"
                      >
                        No hay ventas que coincidan con los filtros.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-3 px-5 py-5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                aria-label="Página anterior"
                className="rounded p-2 hover:bg-slate-100 disabled:opacity-30"
              >
                <ChevronLeft size={20} />
              </button>

              <span className="min-w-8 rounded bg-slate-100 px-3 py-2 text-center text-sm">
                {currentPage}
              </span>

              <span className="text-sm text-slate-500">
                de {totalPages}
              </span>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() =>
                  setPage((value) => Math.min(totalPages, value + 1))
                }
                aria-label="Página siguiente"
                className="rounded p-2 hover:bg-slate-100 disabled:opacity-30"
              >
                <ChevronRight size={20} />
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
