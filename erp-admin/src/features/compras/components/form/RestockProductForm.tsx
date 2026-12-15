"use client";

import { Plus } from "lucide-react";
import { useEffect, useState } from "react";

import {
  getRestockInventoryOptions,
  getRestockPreview,
} from "../../services/purchases.service";
import type {
  RestockInventoryOption,
  RestockPreviewResponse,
} from "../../types/purchases.types";
import { getInventoryById } from "@/features/inventario/services/inventory.service";
import { SearchBar } from "../SearchBar";
import { RestockTable, type RestockSize } from "./RestockTable";

export type RestockDraft = {
  search: string;
  selectedProductId: string;
  sizes: RestockSize[];
};

export type RestockFormErrors = {
  selectedProductId?: string;
  sizes?: Record<string, string | undefined>;
  sizesGeneral?: string;
};

type Props = {
  value: RestockDraft;
  onChange: (value: RestockDraft) => void;
  onSupplierChange: (supplierId: string, supplierName?: string) => void;
  errors?: RestockFormErrors;
};

export function createInitialRestockDraft(): RestockDraft {
  return {
    search: "",
    selectedProductId: "",
    sizes: [],
  };
}

export const INITIAL_RESTOCK_DRAFT = createInitialRestockDraft();

function createNewRow(): RestockSize {
  return {
    id: `new-${crypto.randomUUID()}`,
    size: "",
    color: "",
    currentStock: 0,
    quantity: "",
    unitCost: "",
    isNew: true,
  };
}

export function RestockProductForm({
  value,
  onChange,
  onSupplierChange,
  errors,
}: Props) {
  const [options, setOptions] = useState<RestockInventoryOption[]>([]);
  const [preview, setPreview] = useState<RestockPreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [requestError, setRequestError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    const timeout = window.setTimeout(() => {
      void getRestockInventoryOptions(value.search)
        .then((data) => {
          if (!controller.signal.aborted) {
            setOptions(data);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setRequestError("No se pudo consultar el inventario.");
          }
        });
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [value.search]);

  const selectProduct = async (option: RestockInventoryOption) => {
    setLoading(true);
    setRequestError("");

    try {
      const [result, inventoryResponse] = await Promise.all([
        getRestockPreview(option.id),
        getInventoryById(option.id),
      ]);

      const supplierId = inventoryResponse.data.supplier?.id;

      if (!supplierId) {
        throw new Error(
          "El inventario seleccionado no tiene un proveedor asociado.",
        );
      }

      setPreview(result);
      onSupplierChange(supplierId, inventoryResponse.data.supplier?.name);

      onChange({
        search: option.productName,
        selectedProductId: option.id,
        sizes: result.details.map((detail) => ({
          id: detail.inventoryDetailId,
          size: detail.size,
          color: detail.color,
          currentStock: detail.currentStock,
          quantity: "",
          unitCost: String(detail.currentUnitCost),
        })),
      });
    } catch (error) {
      setRequestError(
        error instanceof Error
          ? error.message
          : "No se pudo cargar el detalle del producto.",
      );
    } finally {
      setLoading(false);
    }
  };

  const total = value.sizes.reduce(
    (sum, row) => sum + (Number(row.quantity) || 0),
    0,
  );

  const totalCost = value.sizes.reduce(
    (sum, row) =>
      sum +
      (Number(row.quantity) || 0) * (Number(row.unitCost) || 0),
    0,
  );

  const updateRow = (
    id: string,
    field: "size" | "color" | "quantity" | "unitCost",
    fieldValue: string,
  ) => {
    onChange({
      ...value,
      sizes: value.sizes.map((row) =>
        row.id === id ? { ...row, [field]: fieldValue } : row,
      ),
    });
  };

  return (
    <section
      aria-labelledby="restock-product-title"
      className="w-full min-w-0 pb-8"
    >
      <h2
        id="restock-product-title"
        className="text-lg font-semibold text-[#202124]"
      >
        Reabastecer producto
      </h2>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(180px,260px)] lg:gap-8">
        <div className="relative min-w-0">
          <label className="mb-2 block text-xs font-medium text-[#525866]">
            Buscar producto
          </label>

          <SearchBar
            value={value.search}
            placeholder="Buscar en el inventario"
            ariaLabel="Buscar producto"
            onChange={(search) => {
              setPreview(null);
              setRequestError("");
              onSupplierChange("");
              onChange({
                search,
                selectedProductId: "",
                sizes: [],
              });
            }}
            className="w-full"
          />

          {!preview && value.search.trim() && (
            <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-md border border-[#D0D5DD] bg-white shadow-lg">
              {options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => void selectProduct(option)}
                  className="flex w-full justify-between gap-3 border-b border-[#EEEEEE] px-3 py-3 text-left text-sm last:border-b-0 hover:bg-[#F5F7FA]"
                >
                  <span>{option.productName}</span>
                  <span className="shrink-0 text-xs text-[#6B6F78]">
                    {option.sku}
                  </span>
                </button>
              ))}
            </div>
          )}

          {loading && (
            <p role="status" className="mt-2 text-sm text-[#6B6F78]">
              Cargando producto...
            </p>
          )}

          {(requestError || errors?.selectedProductId) && (
            <p role="alert" className="mt-2 text-xs text-red-600">
              {requestError || errors?.selectedProductId}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1 lg:gap-3">
          <div>
            <p className="mb-2 text-xs font-medium text-[#6B6F78]">
              Categoría
            </p>
            <p className="border-b border-[#D0D5DD] pb-2 text-sm text-[#202124]">
              {preview?.inventory.category.name ?? "Sin seleccionar"}
            </p>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-[#6B6F78]">
              Marca
            </p>
            <p className="border-b border-[#D0D5DD] pb-2 text-sm text-[#202124]">
              {preview?.inventory.brand ?? "Sin seleccionar"}
            </p>
          </div>
        </div>
      </div>

      {preview && (
        <div className="mt-7">
          <div className="mb-4">
            <p className="text-xs text-[#6B6F78]">Producto seleccionado</p>
            <p className="mt-1 text-sm font-semibold text-[#202124]">
              {preview.inventory.productName}
            </p>
          </div>

          <RestockTable
            rows={value.sizes}
            productName={preview.inventory.productName}
            errors={errors?.sizes}
            onChange={updateRow}
            onRemoveNew={(id) =>
              onChange({
                ...value,
                sizes: value.sizes.filter((row) => row.id !== id),
              })
            }
          />

          <button
            type="button"
            onClick={() =>
              onChange({
                ...value,
                sizes: [...value.sizes, createNewRow()],
              })
            }
            className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-brand-primary hover:underline"
          >
            <Plus
              aria-hidden="true"
              size={19}
              className="rounded-full border border-current"
            />
            Agregar más talla
          </button>

          {errors?.sizesGeneral && (
            <p role="alert" className="mt-2 text-xs text-red-600">
              {errors.sizesGeneral}
            </p>
          )}

          <div className="mt-5 flex flex-col items-end gap-2">
            <div className="flex items-center gap-4">
              <b className="text-sm">Total a reabastecer</b>
              <output className="flex h-9 w-24 items-center justify-center rounded border border-[#D0D5DD] bg-[#F7F7F8] text-sm">
                {total} uds
              </output>
            </div>

            <div className="flex items-center gap-4">
              <b className="text-sm">Costo total</b>
              <output
                aria-label="Costo total de reabastecimiento"
                className="flex h-9 w-24 items-center justify-center rounded border border-[#D0D5DD] bg-[#F7F7F8] text-sm font-semibold"
              >
                ${totalCost.toFixed(2)}
              </output>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
