"use client";

import { useId, useRef, useState } from "react";
import { cancelCustomerOrder } from "@/services/orders/orders.service";
import type { OrderListItem } from "@/types/orders/order.types";

type Props = {
  order: OrderListItem;
  onRefresh: () => Promise<void>;
  onFeedback: (message: string, isError: boolean) => void;
};

export default function OrderCancellationAction({ order, onRefresh, onFeedback }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pendingRef = useRef(false);
  const [isPending, setIsPending] = useState(false);
  const [notes, setNotes] = useState("");
  const titleId = useId();
  const descriptionId = useId();
  const hasOrderId = typeof order.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(order.id);
  const canCancel = order.canCancel === true && hasOrderId &&
    (order.status === "NEW" || order.status === "PENDING");

  async function confirmCancellation() {
    if (pendingRef.current || !canCancel || !order.id || !notes.trim()) return;
    pendingRef.current = true;
    setIsPending(true);
    try {
      await cancelCustomerOrder(order.id, notes);
      onFeedback(`El pedido #${order.orderNumber} fue cancelado.`, false);
    } catch (error) {
      onFeedback(error instanceof Error ? error.message : "No se pudo cancelar el pedido. Inténtalo de nuevo.", true);
    } finally {
      dialogRef.current?.close();
      // Also refresh after rejection: the order may have changed while confirming.
      try {
        await onRefresh();
      } finally {
        pendingRef.current = false;
        setIsPending(false);
      }
    }
  }

  if (order.status === "ON_ROUTE" || order.status === "READY_FOR_PICKUP") {
    return <p className="text-sm text-gray-500">Contacta con el negocio para cancelar.</p>;
  }
  if (!canCancel) return null;

  return (
    <>
      <button
        type="button"
        disabled={isPending}
        onClick={() => { setNotes(""); dialogRef.current?.showModal(); }}
        className="inline-flex min-h-11 items-center justify-center rounded-md border border-red-600 px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Cancelar pedido
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={isPending}
        onCancel={(event) => { if (pendingRef.current) event.preventDefault(); }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-gray-900 shadow-2xl backdrop:bg-stone-900/60 backdrop:backdrop-blur-xs"
      >
        <h2 id={titleId} className="text-lg font-bold">¿Cancelar el pedido?</h2>
        <p id={descriptionId} className="mt-3 text-sm leading-6 text-gray-600">
          Confirma que deseas cancelar el pedido #{order.orderNumber}. Si su estado cambió, la solicitud podría ser rechazada.
        </p>
        <label htmlFor={`${titleId}-notes`} className="mt-4 block text-sm font-medium">Motivo de cancelación *</label>
        <textarea id={`${titleId}-notes`} required maxLength={300} rows={3} value={notes}
          onChange={(event) => setNotes(event.target.value)} disabled={isPending}
          className="mt-2 w-full rounded-lg border border-slate-300 p-3 text-sm focus-visible:outline-brand-primary" />
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button type="button" disabled={isPending} onClick={() => dialogRef.current?.close()}
            className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary disabled:opacity-50">
            Volver
          </button>
          <button type="button" disabled={isPending || !notes.trim()} onClick={() => void confirmCancellation()}
            className="min-h-11 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50">
            {isPending ? "Cancelando..." : "Confirmar cancelación"}
          </button>
        </div>
      </dialog>
    </>
  );
}
