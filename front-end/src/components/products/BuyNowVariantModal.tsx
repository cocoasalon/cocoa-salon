"use client";

import { Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { ProductVariant } from "@/types/products/product.types";

interface BuyNowVariantModalProps {
  productName: string;
  variants: ProductVariant[];
  onClose: () => void;
  onConfirm: (
    variant: ProductVariant,
    quantity: number,
  ) => void | Promise<void>;
  title?: string;
  confirmLabel?: string;
  pendingLabel?: string;
  isConfirming?: boolean;
}

export default function BuyNowVariantModal({
  productName,
  variants,
  onClose,
  onConfirm,
  title = "Elige tu producto",
  confirmLabel = "Ir a comprar",
  pendingLabel = "Procesando...",
  isConfirming = false,
}: BuyNowVariantModalProps) {
  const availableVariants = useMemo(
    () =>
      variants.filter(
        (variant) =>
          variant.available &&
          variant.stock > 0,
      ),
    [variants],
  );

  const colors = useMemo(
    () =>
      Array.from(
        new Map(
          availableVariants.map((variant) => [
            variant.color.hex,
            variant.color,
          ]),
        ).values(),
      ),
    [availableVariants],
  );

  const [colorHex, setColorHex] = useState(
    colors[0]?.hex ?? "",
  );

  const sizes = availableVariants.filter(
    (variant) =>
      variant.color.hex === colorHex,
  );

  const [variantId, setVariantId] = useState(
    sizes[0]?.id ?? "",
  );

  const selectedVariant =
    availableVariants.find(
      (variant) =>
        variant.id === variantId,
    );

  const [quantity, setQuantity] =
    useState(1);

  useEffect(() => {
    const previousOverflow =
      document.body.style.overflow;

    document.body.style.overflow =
      "hidden";

    return () => {
      document.body.style.overflow =
        previousOverflow;
    };
  }, []);

  const chooseColor = (
    nextColorHex: string,
  ) => {
    const firstForColor =
      availableVariants.find(
        (variant) =>
          variant.color.hex ===
          nextColorHex,
      );

    setColorHex(nextColorHex);
    setVariantId(
      firstForColor?.id ?? "",
    );
    setQuantity(1);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="presentation"
      onClick={(event) => {
        event.stopPropagation();

        if (
          event.target === event.currentTarget &&
          !isConfirming
        ) {
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="variant-modal-title"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(event) =>
          event.stopPropagation()
        }
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="variant-modal-title"
              className="text-xl font-bold text-slate-950"
            >
              {title}
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              {productName}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isConfirming}
            aria-label="Cerrar selección"
            className="rounded-full p-2 text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {colors.length > 0 ? (
          <div className="mt-6">
            <p className="mb-3 text-sm font-semibold">
              Color
              <span className="ml-2 font-normal text-slate-500">
                {selectedVariant?.color.name}
              </span>
            </p>

            <div className="flex flex-wrap gap-3">
              {colors.map((color) => (
                <button
                  type="button"
                  key={color.hex}
                  title={color.name}
                  aria-label={`Seleccionar color ${color.name}`}
                  disabled={isConfirming}
                  onClick={() =>
                    chooseColor(
                      color.hex,
                    )
                  }
                  className={`h-9 w-9 rounded-full border-2 ${
                    colorHex ===
                    color.hex
                      ? "border-brand-primary ring-2 ring-brand-primary-soft"
                      : "border-slate-300"
                  }`}
                  style={{
                    backgroundColor:
                      color.hex,
                  }}
                />
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-6">
          <p className="mb-3 text-sm font-semibold">
            Talla
          </p>

          <div className="flex flex-wrap gap-2">
            {sizes.map((variant) => (
              <button
                type="button"
                key={variant.id}
                disabled={isConfirming}
                onClick={() => {
                  setVariantId(
                    variant.id,
                  );
                  setQuantity(1);
                }}
                className={`h-12 min-w-12 rounded-lg border-2 bg-white px-3 text-sm font-medium transition ${
                  variantId ===
                  variant.id
                    ? "border-slate-950 text-slate-950 shadow-sm"
                    : "border-slate-400 text-slate-700 hover:border-slate-700"
                } disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400`}
              >
                {variant.size}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6">
          <p className="mb-3 text-sm font-semibold">
            Cantidad
          </p>

          <div className="inline-flex h-11 items-center overflow-hidden rounded-md border border-slate-300 bg-slate-50">
            <button
              type="button"
              disabled={
                quantity <= 1 ||
                isConfirming
              }
              onClick={() =>
                setQuantity(
                  (value) =>
                    Math.max(
                      1,
                      value - 1,
                    ),
                )
              }
              aria-label="Disminuir cantidad"
              className="flex h-full w-11 items-center justify-center disabled:opacity-30"
            >
              <Minus className="h-4 w-4" />
            </button>

            <span className="min-w-10 text-center text-sm font-semibold">
              {quantity}
            </span>

            <button
              type="button"
              disabled={
                !selectedVariant ||
                quantity >=
                  selectedVariant.stock ||
                isConfirming
              }
              onClick={() =>
                setQuantity(
                  (value) =>
                    Math.min(
                      selectedVariant?.stock ?? 1,
                      value + 1,
                    ),
                )
              }
              aria-label="Aumentar cantidad"
              className="flex h-full w-11 items-center justify-center disabled:opacity-30"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {selectedVariant ? (
            <p className="mt-2 text-xs text-slate-500">
              Máximo{" "}
              {selectedVariant.stock}{" "}
              unidades
            </p>
          ) : null}
        </div>

        <button
          type="button"
          disabled={
            !selectedVariant ||
            isConfirming
          }
          onClick={() => {
            if (selectedVariant) {
              void onConfirm(
                selectedVariant,
                quantity,
              );
            }
          }}
          className="mt-8 h-12 w-full rounded-sm border-b-2 border-black/20 bg-brand-primary px-8 text-base font-semibold text-brand-text-claro shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2),0_4px_12px_rgba(0,0,0,0.15)] transition-all duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-brand-primary-hover enabled:hover:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3),0_8px_16px_rgba(0,0,0,0.2)] enabled:active:translate-y-0.5 enabled:active:border-b-0 enabled:active:shadow-[inset_0_2px_4px_rgba(0,0,0,0.3)] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
        >
          {isConfirming
            ? pendingLabel
            : confirmLabel}
        </button>
      </section>
    </div>
  );
}
