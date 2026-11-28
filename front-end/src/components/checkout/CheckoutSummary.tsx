"use client";

import { useState } from "react";
import { ChevronDown, ShoppingBag } from "lucide-react";

import type { CheckoutPreviewResponse } from "@/types/checkout/checkout.types";

interface Props {
  preview: CheckoutPreviewResponse | null;
  items: CheckoutSummaryItem[];
  onContinue: () => void;
}

export interface CheckoutSummaryItem {
  id: string;
  name: string;
  imageUrl?: string | null;
  quantity: number;
  total: number;
}

export default function CheckoutSummary({
  preview,
  items,
  onContinue,
}: Props) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <aside className="h-fit rounded-md border border-[#dedbd3] bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.025)] lg:sticky lg:top-24 lg:p-5">
      <button
        type="button"
        onClick={() => setMobileOpen((value) => !value)}
        aria-expanded={mobileOpen}
        aria-controls="checkout-summary-panel"
        className="flex w-full items-center justify-between py-2 text-left font-serif text-lg font-semibold text-[#29251f] lg:hidden"
      >
        Resumen del pedido

        <ChevronDown
          className={`h-5 w-5 text-[#8b7955] transition-transform ${
            mobileOpen ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      <div
        id="checkout-summary-panel"
        className={`${
          mobileOpen ? "block" : "hidden"
        } border-t border-[#eeeae2] pt-4 lg:block lg:border-0 lg:pt-0`}
      >
        <h2 className="mb-5 hidden font-serif text-xl font-semibold text-[#29251f] lg:block">
          Resumen del pedido
        </h2>

        {items.length > 0 && (
          <ul className="mb-5 max-h-72 space-y-4 overflow-y-auto border-b border-[#e8e4dc] pb-5">
            {items.map((item) => (
              <li
                key={item.id}
                className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-3"
              >
                <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-md bg-[#f7f5f0]">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <ShoppingBag
                      className="h-6 w-6 text-[#a49a87]"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-medium text-[#29251f]">
                    {item.name}
                  </p>
                  <p className="mt-1 text-xs text-[#81796d]">
                    Cantidad: {item.quantity}
                  </p>
                </div>

                <p className="text-sm font-semibold text-[#29251f]">
                  ${item.total.toFixed(2)}
                </p>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-4">
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex justify-between gap-3 text-[#716b62]">
              <dt>Subtotal</dt>
              <dd className="tabular-nums text-[#29251f]">
                ${preview?.subtotal ?? "0.00"}
              </dd>
            </div>

            <div className="flex justify-between gap-3 text-[#716b62]">
              <dt>Descuento</dt>
              <dd className="tabular-nums text-[#29251f]">
                -${preview?.discountTotal ?? "0.00"}
              </dd>
            </div>

            <div className="flex justify-between gap-3 text-[#716b62]">
              <dt>Envío</dt>
              <dd className="tabular-nums text-[#29251f]">
                ${preview?.shippingTotal ?? "0.00"}
              </dd>
            </div>
          </dl>

          <div className="border-t border-[#e8e4dc]" />

          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-[#29251f]">
              Total a pagar
            </span>
            <span className="text-xl font-bold tabular-nums text-[#29251f]">
              ${preview?.total ?? "0.00"}
            </span>
          </div>

          {preview?.freeShippingApplied && (
            <p className="text-xs font-medium text-green-700">
              Envío gratis aplicado
            </p>
          )}

          <button
            type="button"
            onClick={onContinue}
            className="w-full rounded-md bg-[#17151a] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#39343d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c5a45d]"
          >
            Continuar
          </button>
        </div>
      </div>
    </aside>
  );
}
