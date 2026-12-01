"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { VariantRow } from "./VariantRow";
import type {
  PurchaseVariantErrors,
  PurchaseVariantField,
  PurchaseVariantValue,
} from "../../types/purchase-variant.types";
import type { PurchaseCategory } from "@/features/categorias/services/categories.service";
import { CategoryManagerModal } from "@/features/categorias/components/CategoryManagerModal";

export type NewProductDraft = {
  name: string;
  brand: string;
  category: string;
  gender: ProductGender;
  variants: PurchaseVariantValue[];
};

export type ProductGender = "FEMALE" | "MALE" | "UNISEX" | "EMPTY" | "";

type NewProductFormProps = {
  value: NewProductDraft;
  onChange: (value: NewProductDraft) => void;
  categories: readonly PurchaseCategory[];
  categoriesLoading: boolean;
  categoriesError: string | null;
  onCategoriesChanged: () => Promise<void>;
  errors?: NewProductFormErrors;
  allowVariantRemoval?: boolean;
  showStockTotal?: boolean;
};

export type NewProductFormErrors = {
  name?: string;
  brand?: string;
  category?: string;
  variants?: Record<string, PurchaseVariantErrors>;
  variantsGeneral?: string;
};

function createVariant(id?: string): PurchaseVariantValue {
  const fallbackId = `variant-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  return {
    id:
      id ??
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : fallbackId),
    size: "",
    quantity: "",
    unitCost: "",
    color: "",
  };
}

export function createInitialNewProductDraft(): NewProductDraft {
  return {
    name: "",
    brand: "",
    category: "",
    gender: "",
    variants: [createVariant()],
  };
}

export function NewProductForm({
  value,
  onChange,
  categories,
  categoriesLoading,
  categoriesError,
  onCategoriesChanged,
  errors,
  allowVariantRemoval = false,
  showStockTotal = false,
}: NewProductFormProps) {
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);

  const updateVariant = (
    id: string,
    field: PurchaseVariantField,
    fieldValue: string,
  ) => {
    onChange({
      ...value,
      variants: value.variants.map((variant) =>
        variant.id === id ? { ...variant, [field]: fieldValue } : variant,
      ),
    });
  };

  const addVariant = () => {
    onChange({ ...value, variants: [...value.variants, createVariant()] });
  };

  const removeVariant = (id: string) => {
    if (value.variants.length === 1) return;

    onChange({
      ...value,
      variants: value.variants.filter((variant) => variant.id !== id),
    });
  };

  const stockTotal = value.variants.reduce((sum, variant) => {
    const quantity = Number(variant.quantity);
    return Number.isFinite(quantity) && quantity >= 0 ? sum + quantity : sum;
  }, 0);

  return (
    <section aria-labelledby="new-product-title" className="w-full min-w-0">
      <h2
        id="new-product-title"
        className="text-lg font-semibold text-[#202124]"
      >
        Añadir compra
      </h2>

      {/* Datos generales del producto */}
      <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-5 lg:grid-cols-[2fr_1fr_1fr]">
        <div className="min-w-0">
          <label
            htmlFor="purchase-product-name"
            className="mb-2 block text-xs font-medium text-[#525866]"
          >
            Nombre del producto
          </label>
          <input
            id="purchase-product-name"
            type="text"
            value={value.name}
            placeholder="Ej. Shampoo reparador"
            aria-invalid={errors?.name ? true : undefined}
            aria-describedby={
              errors?.name ? "purchase-product-name-error" : undefined
            }
            onChange={(event) =>
              onChange({ ...value, name: event.target.value })
            }
            className="h-[38px] w-full min-w-0 rounded-[6px] border border-[#D0D5DD] bg-white px-3 text-xs text-[#202124] outline-none placeholder:text-[#98A2B3] focus:border-brand-primary focus:ring-1 focus:ring-brand-primary"
          />
          <div className="min-h-5 pt-1">
            {errors?.name && (
              <p
                id="purchase-product-name-error"
                role="alert"
                className="text-xs text-red-600"
              >
                {errors.name}
              </p>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <label
            htmlFor="purchase-category"
            className="mb-2 block text-xs font-medium text-[#525866]"
          >
            Categoría
          </label>
          <select
            id="purchase-category"
            value={value.category}
            aria-invalid={errors?.category ? true : undefined}
            aria-describedby={
              errors?.category || categoriesError
                ? "purchase-category-error"
                : undefined
            }
            onChange={(event) =>
              onChange({ ...value, category: event.target.value })
            }
            disabled={categoriesLoading || Boolean(categoriesError)}
            className="h-[38px] w-full min-w-0 rounded-[6px] border border-[#D0D5DD] bg-white px-3 text-xs text-[#202124] outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary disabled:bg-gray-50"
          >
            <option value="">
              {categoriesLoading
                ? "Cargando categorías..."
                : categoriesError
                  ? "Categorías no disponibles"
                  : categories.length === 0
                    ? "No hay categorías"
                    : "Seleccionar"}
            </option>
            {categories.map((category) => (
              <option key={category.id} value={String(category.id)}>
                {category.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setCategoryManagerOpen(true)}
            className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-primary hover:underline"
          >
            <Plus className="size-3" />
            Agregar o administrar categorías
          </button>

          <div className="min-h-5 pt-1">
            {(errors?.category || categoriesError) && (
              <p
                id="purchase-category-error"
                role="alert"
                className="text-xs text-red-600"
              >
                {errors?.category ?? categoriesError}
              </p>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <label
            htmlFor="purchase-product-brand"
            className="mb-2 block text-xs font-medium text-[#525866]"
          >
            Marca
          </label>
          <input
            id="purchase-product-brand"
            type="text"
            list="purchase-brand-options"
            value={value.brand}
            placeholder="Seleccionar o escribir"
            aria-invalid={errors?.brand ? true : undefined}
            aria-describedby={
              errors?.brand ? "purchase-product-brand-error" : undefined
            }
            onChange={(event) =>
              onChange({ ...value, brand: event.target.value })
            }
            className="h-[38px] w-full min-w-0 rounded-[6px] border border-[#D0D5DD] bg-white px-3 text-xs text-[#202124] outline-none placeholder:text-[#98A2B3] focus:border-brand-primary focus:ring-1 focus:ring-brand-primary"
          />
          <datalist id="purchase-brand-options" />

          <div className="min-h-5 pt-1">
            {errors?.brand && (
              <p
                id="purchase-product-brand-error"
                role="alert"
                className="text-xs text-red-600"
              >
                {errors.brand}
              </p>
            )}
          </div>
        </div>
      </div>

      <CategoryManagerModal
        open={categoryManagerOpen}
        categories={categories}
        onClose={() => setCategoryManagerOpen(false)}
        onChanged={onCategoriesChanged}
        onCreated={(category) =>
          onChange({ ...value, category: String(category.id) })
        }
        onDeleted={(categoryId) => {
          if (value.category === String(categoryId)) {
            onChange({ ...value, category: "" });
          }
        }}
      />

      {/* Ingreso de stock */}
      <fieldset className="mt-5 border-t border-[#E5E7EB] pt-4">
        <legend className="text-sm font-semibold text-[#202124]">
          Ingreso de stock
        </legend>

        <p className="mb-3 mt-1 text-xs text-[#737B8C]">
          Agrega una fila por cada presentación o tono que compraste.
        </p>

        <div className="space-y-3">
          {value.variants.map((variant, index) => (
            <VariantRow
              key={variant.id}
              value={variant}
              onChange={updateVariant}
              onAdd={addVariant}
              showAddButton={index === value.variants.length - 1}
              onRemove={
                allowVariantRemoval && value.variants.length > 1
                  ? removeVariant
                  : undefined
              }
              errors={errors?.variants?.[variant.id]}
            />
          ))}
        </div>

        {errors?.variantsGeneral && (
          <p role="alert" className="mt-2 text-xs text-red-600">
            {errors.variantsGeneral}
          </p>
        )}
      </fieldset>

      {showStockTotal && (
        <div className="mt-4 text-center">
          <p className="text-sm font-semibold">STOCK TOTAL</p>
          <output
            aria-label="Stock total"
            className="mt-1 block text-lg font-bold"
          >
            {stockTotal}
          </output>
        </div>
      )}
    </section>
  );
}
