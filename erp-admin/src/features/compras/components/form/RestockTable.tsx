"use client";

import { Trash2 } from "lucide-react";
import { ColorHexInput } from "./ColorHexInput";

export type RestockSize = {
  id: string;
  size: string;
  color: string;
  currentStock: number;
  quantity: string;
  unitCost: string;
  isNew?: boolean;
};

type EditableRestockField = "size" | "color" | "quantity" | "unitCost";

type RestockTableProps = {
  rows: RestockSize[];
  productName?: string;
  onChange: (id: string, field: EditableRestockField, value: string) => void;
  onRemoveNew: (id: string) => void;
  errors?: Record<string, string | undefined>;
};

export function RestockTable({
  rows,
  productName = "Producto",
  onChange,
  onRemoveNew,
  errors,
}: RestockTableProps) {
  return (
    <div className="w-full min-w-0">
      <h3 className="mb-3 text-sm font-semibold text-[#424B46]">
        Reabastecimiento de stock por presentación
      </h3>

      <div className="w-full overflow-x-auto">
        <table className="w-full min-w-[700px] table-fixed border-collapse text-sm">
          <colgroup>
            <col className="w-[29%]" />
            <col className="w-[17%]" />
            <col className="w-[23%]" />
            <col className="w-[23%]" />
            <col className="w-[8%]" />
          </colgroup>

          <thead className="bg-[#111111] text-white">
            <tr>
              {["Producto", "Existencia actual", "Cantidad a reabastecer", "Costo unitario", ""].map(
                (label, index) => (
                  <th
                    key={label || `actions-${index}`}
                    scope="col"
                    className="h-11 px-3 py-2 text-center text-xs font-semibold"
                  >
                    {label || <span className="sr-only">Acciones</span>}
                  </th>
                ),
              )}
            </tr>
          </thead>

          <tbody>
            {rows.map((row, index) => {
              const errorId = `restock-${row.id}-error`;
              const error = errors?.[row.id];

              return (
                <tr
                  key={row.id}
                  className={index % 2 === 0 ? "bg-[#F3F3F3]" : "bg-white"}
                >
                  <td className="px-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[#202124]">
                        {productName}
                      </p>
                      <p className="mt-1 text-[11px] text-[#737B8C]">
                        {row.size || "Sin talla"} · {row.color || "Sin color"}
                      </p>
                      {row.isNew && (
                        <span className="text-[10px] font-semibold text-brand-primary">
                          Nueva presentación
                        </span>
                      )}
                    </div>

                    {row.isNew && (
                      <div className="mt-2 space-y-2">
                        <input
                          aria-label="Nueva talla"
                          value={row.size}
                          placeholder="Presentación"
                          onChange={(event) =>
                            onChange(row.id, "size", event.target.value)
                          }
                          className="h-8 w-full rounded border border-[#D0D5DD] bg-white px-2 text-xs outline-none focus:border-brand-primary"
                        />
                        <ColorHexInput
                          ariaLabel="Color de la nueva presentación"
                          value={row.color}
                          onChange={(color) =>
                            onChange(row.id, "color", color)
                          }
                        />
                      </div>
                    )}
                  </td>

                  <td className="px-3 py-3 text-center text-sm">
                    {row.isNew ? "Nueva" : row.currentStock}
                  </td>

                  <td className="px-3 py-3">
                    <input
                      aria-label={`Cantidad a reabastecer para ${row.size || "nueva presentación"}`}
                      type="number"
                      min={0}
                      step={1}
                      value={row.quantity}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? errorId : undefined}
                      onChange={(event) =>
                        onChange(row.id, "quantity", event.target.value)
                      }
                      className="mx-auto block h-9 w-[100px] max-w-full rounded-[5px] border border-[#D0D5DD] bg-white px-2 text-center text-sm outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary"
                    />
                  </td>

                  <td className="px-3 py-3">
                    <div className="mx-auto flex w-[110px] max-w-full items-center gap-2">
                      <span>$</span>
                      <input
                        aria-label={`Costo unitario para ${row.size || "nueva presentación"}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={row.unitCost}
                        onChange={(event) =>
                          onChange(row.id, "unitCost", event.target.value)
                        }
                        className="h-9 w-full min-w-0 rounded-[5px] border border-[#D0D5DD] bg-white px-2 text-center text-sm outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary"
                      />
                    </div>
                  </td>

                  <td className="px-2 py-3 text-center">
                    {row.isNew && (
                      <button
                        type="button"
                        aria-label="Eliminar nueva presentación"
                        onClick={() => onRemoveNew(row.id)}
                        className="inline-flex size-8 items-center justify-center rounded text-red-600 hover:bg-red-50"
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                  </td>

                  {error && (
                    <td colSpan={5} className="px-3 pb-2">
                      <p id={errorId} role="alert" className="text-xs text-red-600">
                        {error}
                      </p>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
