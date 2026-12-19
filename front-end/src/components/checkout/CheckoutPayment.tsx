"use client";

import { CreditCard, Store } from "lucide-react";
import type { ReactNode } from "react";
import type { DeliveryType, PaymentMethod } from "@/types/checkout/checkout.types";

interface CheckoutPaymentProps {
  onContinue?: () => void;
  isSubmitting?: boolean;
  confirmationFields?: ReactNode;
  deliveryType: DeliveryType;
  method: PaymentMethod;
  cuboAvailable: boolean;
  onMethodChange: (method: PaymentMethod) => void;
}

export default function CheckoutPayment({
  onContinue,
  isSubmitting = false,
  confirmationFields,
  deliveryType,
  method,
  cuboAvailable,
  onMethodChange,
}: CheckoutPaymentProps) {
  const isPickup = deliveryType === "STORE_PICKUP";
  const canContinue = method === "PAY_AT_STORE" ? isPickup : cuboAvailable;
  return (
    <section className="space-y-5">
      <label className={`flex items-center gap-3 rounded-lg border p-4 ${method === "CUBO" && cuboAvailable ? "border-brand-primary" : "border-brand-border"} ${cuboAvailable ? "cursor-pointer" : "opacity-60"}`}>
        <input type="radio" name="paymentMethod" value="CUBO" checked={method === "CUBO" && cuboAvailable} disabled={!cuboAvailable || isSubmitting} onChange={() => onMethodChange("CUBO")} />
        <CreditCard className="size-6 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">Pago en línea con Cubo</p>
          <p className="text-sm text-brand-text-muted">{cuboAvailable ? "Completa tu pago de forma segura en la plataforma de Cubo." : "Temporalmente no disponible."}</p>
        </div>
      </label>
      {isPickup && (
        <label className={`flex cursor-pointer items-center gap-3 rounded-lg border p-4 ${method === "PAY_AT_STORE" ? "border-brand-primary" : "border-brand-border"}`}>
          <input type="radio" name="paymentMethod" value="PAY_AT_STORE" checked={method === "PAY_AT_STORE"} disabled={isSubmitting} onChange={() => onMethodChange("PAY_AT_STORE")} />
          <Store className="size-6 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Pagar en local</p>
            <p className="text-sm text-brand-text-muted">Paga al retirar tu pedido en la sucursal seleccionada.</p>
          </div>
        </label>
      )}
      {!canContinue && <p className="text-sm text-brand-text-muted">Selecciona retiro en tienda para pagar en local.</p>}
      {confirmationFields}
      <button type="button" disabled={isSubmitting || !canContinue} onClick={onContinue}
        className="w-full rounded-md bg-brand-primary px-5 py-3 font-semibold text-brand-text-claro disabled:opacity-50">
        {isSubmitting ? "Procesando pedido..." : method === "PAY_AT_STORE" ? "Confirmar pedido" : "Continuar al pago"}
      </button>
    </section>
  );
}
