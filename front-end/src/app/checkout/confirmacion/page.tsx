"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PaymentResultPage from "../resultado/page";

type StoreOrder = {
  orderNumber: string;
  paymentDeadline: string | null;
  total: string;
  registered: boolean;
};

export default function ConfirmationPage() {
  const [isStorePayment, setIsStorePayment] = useState<boolean | null>(null);
  const [order, setOrder] = useState<StoreOrder | null>(null);

  useEffect(() => {
    const storePayment = new URLSearchParams(window.location.search).get("method") === "store";
    setIsStorePayment(storePayment);
    if (!storePayment) return;
    try {
      const raw = sessionStorage.getItem("cocoa_store_order");
      if (raw) {
        const saved = JSON.parse(raw) as StoreOrder;
        if (typeof saved.orderNumber === "string") setOrder(saved);
      }
    } catch {
      setOrder(null);
    }
  }, []);

  if (isStorePayment === null) return <main className="py-16 text-center">Cargando pedido...</main>;
  if (!isStorePayment) return <PaymentResultPage />;

  return (
    <main className="mx-auto max-w-xl px-5 py-16 text-center">
      <h1 className="text-3xl font-semibold">{order ? "¡Pedido registrado!" : "Consulta tu pedido"}</h1>
      {order ? (
        <>
          <p className="mt-4 font-medium">Pedido #{order.orderNumber}</p>
          <p className="mt-2 text-brand-text-muted">Tu pago está pendiente. Paga al retirar en la sucursal seleccionada.</p>
          <p className="mt-4 font-semibold">Total a pagar: ${order.total}</p>
          {order.paymentDeadline && (
            <p className="mt-2 text-sm text-brand-text-muted">
              Fecha límite de pago: {new Date(order.paymentDeadline).toLocaleString("es-SV", { timeZone: "America/El_Salvador" })}
            </p>
          )}
        </>
      ) : <p className="mt-4">No se encontró la información del pedido en este navegador.</p>}
      <div className="mt-6 flex flex-col gap-3">
        {order?.registered && <Link href="/cuenta/pedidos" className="rounded-md bg-brand-primary px-5 py-3 font-semibold text-brand-text-claro">Ver mis pedidos</Link>}
        <Link href="/productos" className="rounded-md border px-5 py-3">Volver a la tienda</Link>
      </div>
    </main>
  );
}
