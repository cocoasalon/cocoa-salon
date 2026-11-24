"use client";

import { useEffect } from "react";
import type { CartLine } from "../types/punto-venta.types";

interface CashPaymentModalProps {
  readonly open: boolean;
  readonly cart: readonly CartLine[];
  readonly total: number;
  readonly discountPercentage: number;
  readonly amountReceived: string;
  readonly onAmountReceivedChange: (value: string) => void;
  readonly cashChange: number;
  readonly cashPaymentIsValid: boolean;
  readonly checkoutError: string | null;
  readonly checkoutLoading: boolean;
  readonly onCheckout: () => void;
  readonly onClose: () => void;
}

export function CashPaymentModal({
  open,
  cart,
  total,
  discountPercentage,
  amountReceived,
  onAmountReceivedChange,
  cashChange,
  cashPaymentIsValid,
  checkoutError,
  checkoutLoading,
  onCheckout,
  onClose,
}: CashPaymentModalProps) {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !checkoutLoading) onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, checkoutLoading, onClose]);

  if (!open) return null;

  const subtotalCents = cart.reduce(
    (sum, line) => sum + Math.round(line.subtotal * 100),
    0,
  );
  const discountCents = Math.round(
    subtotalCents * discountPercentage / 100,
  );
  const taxCents = Math.round(
    Math.max(0, subtotalCents - discountCents) * 13 / 113,
  );
  const normalizedAmount = amountReceived.trim();
  const hasAmount = normalizedAmount !== "";
  const isAmountFormatValid =
    /^\d+(\.\d{1,2})?$/.test(normalizedAmount) &&
    Number.isFinite(Number(normalizedAmount)) &&
    Number(normalizedAmount) >= 0;

  const invalidAmount = hasAmount && !isAmountFormatValid;
  const insufficient =
    hasAmount && isAmountFormatValid && !cashPaymentIsValid;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !checkoutLoading) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="cash-payment-title"
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-[#EAECF0] px-6 py-4">
          <h2 id="cash-payment-title" className="text-xl font-bold text-[#101828]">
            Confirmar pago en efectivo
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={checkoutLoading}
            aria-label="Cerrar modal"
            className="rounded-lg px-3 py-1 text-2xl text-[#667085] hover:bg-[#F2F4F7] disabled:opacity-50"
          >
            ×
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
          <section>
            <h3 className="mb-3 text-sm font-semibold text-[#344054]">
              Detalle de la venta
            </h3>

            <div className="space-y-3">
              {cart.map((line) => (
                <div
                  key={line.id}
                  className="flex items-center justify-between gap-4 border-b border-[#F2F4F7] pb-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#101828]">
                      {line.name}
                    </p>
                    <p className="text-xs text-[#667085]">
                      {line.type === "PRODUCT" ? "Producto" : "Servicio"} · Cantidad: {line.quantity}
                    </p>
                    <p className="text-xs text-[#667085]">
                      ${line.unitPrice.toFixed(2)} c/u
                    </p>
                  </div>
                  <p className="shrink-0 text-sm font-semibold text-[#344054]">
                    ${line.subtotal.toFixed(2)}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl bg-[#F9FAFB] p-4">
            <h3 className="mb-3 text-sm font-semibold text-[#344054]">
              Resumen de la venta
            </h3>

            <dl className="space-y-2 text-sm">
              <div className="flex justify-between text-[#667085]">
                <dt>Subtotal</dt>
                <dd className="text-[#344054]">${(subtotalCents / 100).toFixed(2)}</dd>
              </div>
              <div className="flex justify-between text-[#667085]">
                <dt>Descuento ({discountPercentage}%)</dt>
                <dd className="text-[#344054]">−${(discountCents / 100).toFixed(2)}</dd>
              </div>
              <div className="flex justify-between text-[#667085]">
                <dt>IVA incluido (13%)</dt>
                <dd className="text-[#344054]">${(taxCents / 100).toFixed(2)}</dd>
              </div>
              <div className="flex justify-between border-t border-[#EAECF0] pt-3 font-bold">
                <dt className="text-[#344054]">Total</dt>
                <dd className="text-xl text-brand-primary">${total.toFixed(2)}</dd>
              </div>
            </dl>
          </section>

          <section>
            <h3 className="mb-3 text-sm font-semibold text-[#344054]">
              Método de pago
            </h3>
            <div className="rounded-lg border border-brand-primary bg-brand-primary-soft px-4 py-3 text-sm font-semibold text-brand-primary">
              Efectivo
            </div>
          </section>

          <section>
            <label
              htmlFor="pos-amount-received"
              className="mb-2 block text-sm font-semibold text-[#344054]"
            >
              Efectivo recibido
            </label>

            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#667085]">
                $
              </span>
              <input
                autoFocus
                id="pos-amount-received"
                type="text"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={amountReceived}
                onChange={(event) => onAmountReceivedChange(event.target.value)}
                placeholder="0.00"
                disabled={checkoutLoading}
                className="h-12 w-full rounded-lg border border-[#D0D5DD] bg-white pl-7 pr-3 text-sm text-[#344054] outline-none focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20"
              />
            </div>

            <button
              type="button"
              onClick={() => onAmountReceivedChange(total.toFixed(2))}
              disabled={checkoutLoading}
              className="mt-2 w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-2.5 text-sm font-semibold text-[#344054] hover:bg-[#F2F4F7] disabled:opacity-50"
            >
              Pago exacto
            </button>

            <div className="mt-3 min-h-12">
              {invalidAmount ? (
                <p role="alert" className="rounded-lg bg-[#FEF3F2] p-3 text-sm font-medium text-[#B42318]">
                  Se requiere un monto válido.
                </p>
              ) : insufficient ? (
                <p role="alert" className="rounded-lg bg-[#FEF3F2] p-3 text-sm font-medium text-[#B42318]">
                  El monto recibido debe ser igual o mayor al total de la venta (${total.toFixed(2)}).
                </p>
              ) : cashPaymentIsValid && hasAmount && isAmountFormatValid ? (
                <div className="flex items-center justify-between rounded-lg bg-[#ECFDF3] p-3">
                  <span className="text-sm font-medium text-[#027A48]">Cambio a devolver</span>
                  <span className="text-lg font-bold text-[#027A48]">${cashChange.toFixed(2)}</span>
                </div>
              ) : (
                <div className="flex items-center justify-between p-3 text-sm">
                  <span className="font-medium text-[#667085]">Cambio a devolver</span>
                  <span className="font-semibold text-[#667085]">—</span>
                </div>
              )}
            </div>
          </section>

          {checkoutError && (
            <div role="alert" className="rounded-lg bg-[#FEF3F2] p-3 text-sm text-[#B42318]">
              {checkoutError}
            </div>
          )}
        </div>

        <footer className="flex shrink-0 gap-3 border-t border-[#EAECF0] bg-white p-5">
          <button
            type="button"
            onClick={onClose}
            disabled={checkoutLoading}
            className="h-11 flex-1 rounded-lg border border-[#D0D5DD] bg-white text-sm font-semibold text-[#344054] hover:bg-[#F2F4F7] disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onCheckout}
            disabled={!cashPaymentIsValid || checkoutLoading}
            className="h-11 flex-1 rounded-lg bg-brand-primary text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:bg-[#D0D5DD]"
          >
            {checkoutLoading ? "Procesando..." : `Cobrar $${total.toFixed(2)}`}
          </button>
        </footer>
      </section>
    </div>
  );
}

