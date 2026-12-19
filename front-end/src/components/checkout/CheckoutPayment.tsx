"use client";

import { CreditCard } from "lucide-react";
import type { ReactNode } from "react";

interface CheckoutPaymentProps {
  onContinue?: () => void;
  isSubmitting?: boolean;
  confirmationFields?: ReactNode;
}

export default function CheckoutPayment({
  onContinue,
  isSubmitting = false,
  confirmationFields,
}: CheckoutPaymentProps) {
  return (
    <section className="space-y-5">
      <div className="flex items-center gap-3 rounded-lg border border-brand-border p-4">
        <CreditCard className="size-6 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">Pago en línea con Cubo</p>
          <p className="text-sm text-brand-text-muted">Completa tu pago de forma segura en la plataforma de Cubo.</p>
        </div>
      </div>
      {confirmationFields}
      <button type="button" disabled={isSubmitting} onClick={onContinue}
        className="w-full rounded-md bg-brand-primary px-5 py-3 font-semibold text-brand-text-claro disabled:opacity-50">
        {isSubmitting ? "Preparando el pago..." : "Continuar al pago"}
      </button>
    </section>
  );
}
