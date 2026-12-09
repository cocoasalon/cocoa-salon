"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId } from "react";

import { ColorHexInput } from "./ColorHexInput";
import type {
  PurchaseVariantErrors,
  PurchaseVariantField,
  PurchaseVariantValue,
} from "../../types/purchase-variant.types";

export interface VariantRowProps {
  value: PurchaseVariantValue;
  onChange: (id: string, field: PurchaseVariantField, value: string) => void;
  onAdd: () => void;
  onRemove?: (id: string) => void;
  showAddButton?: boolean;
  disabled?: boolean;
  errors?: PurchaseVariantErrors;
  className?: string;
}

const fields: Array<{
  name: PurchaseVariantField;
  label: string;
}> = [
  { name: "size", label: "Presentación / Tono" },
  { name: "quantity", label: "Cantidad" },
  { name: "unitCost", label: "Costo unitario" },
  { name: "color", label: "Color" },
];

export function VariantRow({
  value,
  onChange,
  onAdd,
  onRemove,
  showAddButton = false,
  disabled = false,
  errors,
  className = "",
}: VariantRowProps) {
  const generatedId = useId();

  return (
    <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[1.3fr_0.8fr_1fr_1fr_auto] xl:items-start ${className}`}>
      {fields.map((field) => {
        const inputId = `${generatedId}-${field.name}`;
        const error = errors?.[field.name];
        const errorId = `${inputId}-error`;

        return (
          <div key={field.name} className="min-w-0">
            <label
              htmlFor={inputId}
              className="mb-2 block text-xs font-medium text-gray-600"
            >
              {field.label}
            </label>

            {field.name === "color" ? (
              <ColorHexInput
                value={value.color}
                disabled={disabled}
                ariaLabel="Color de la variante"
                onChange={(color) => onChange(value.id, "color", color)}
                className="w-full"
              />
            ) : (
              <input
                id={inputId}
                type="text"
                value={value[field.name]}
                disabled={disabled}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) =>
                  onChange(value.id, field.name, event.target.value)
                }
                className="h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors focus:border-brand-primary focus:ring-1 focus:ring-brand-primary disabled:cursor-not-allowed disabled:bg-gray-50 disabled:opacity-60"
              />
            )}

            <div className="min-h-6 pt-1">
              {error && (
                <p id={errorId} role="alert" className="text-xs text-red-600">
                  {error}
                </p>
              )}
            </div>
          </div>
        );
      })}

      <div className="flex items-center gap-2 xl:pt-7">
        {showAddButton && (
          <button
            type="button"
            aria-label="Agregar otra presentación"
            disabled={disabled}
            onClick={onAdd}
            className="flex size-9 shrink-0 items-center justify-center rounded-md border border-brand-primary bg-white text-brand-primary transition-colors hover:bg-brand-secondary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        )}

        {onRemove && (
          <button
            type="button"
            aria-label={`Eliminar presentación ${value.size || "sin nombre"}`}
            disabled={disabled}
            onClick={() => onRemove(value.id)}
            className="flex size-9 shrink-0 items-center justify-center rounded-md text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 size={17} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
