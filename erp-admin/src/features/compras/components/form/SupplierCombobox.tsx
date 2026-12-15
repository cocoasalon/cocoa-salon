"use client";

import { Check, ChevronDown } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { useDismissibleLayer } from "@/hooks/useDismissibleLayer";
import { usePurchaseSuppliers } from "../../hooks/usePurchaseSuppliers";

type SupplierOption = { id: string; provider: string };

interface SupplierComboboxProps {
  id: string;
  value: string;
  selectedLabel: string;
  onChange: (supplier: SupplierOption) => void;
  labelledBy: string;
  describedBy?: string;
  invalid?: boolean;
  joined?: boolean;
}

export function SupplierCombobox({
  id, value, selectedLabel, onChange, labelledBy, describedBy, invalid, joined,
}: SupplierComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const { suppliers, loading, loadingMore, error, hasMore, loadMore, retry } = usePurchaseSuppliers(search);
  const listboxId = `${id}-listbox`;
  const selection = value ? selectedLabel || "Proveedor actual" : "";
  const activeIndex = suppliers.findIndex((supplier) => supplier.id === activeId);
  const activeOption = open && !loading && activeIndex >= 0 ? suppliers[activeIndex] : null;

  const close = () => {
    setOpen(false);
    setActiveId(null);
  };
  const show = () => {
    if (!open) {
      setSearch("");
      setActiveId(null);
      setOpen(true);
    }
  };
  useDismissibleLayer({ enabled: open, refs: [containerRef], onDismiss: close, escapeKey: false });

  const select = (supplier: SupplierOption) => {
    onChange(supplier);
    close();
    inputRef.current?.focus({ preventScroll: true });
  };
  const moveTo = (index: number) => {
    const option = suppliers[index];
    if (!option) return;
    setActiveId(option.id);
    listRef.current?.children[index]?.scrollIntoView({ block: "nearest" });
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        show();
        if (!search && !loading) moveTo(event.key === "ArrowDown" ? 0 : suppliers.length - 1);
      } else if (!loading) {
        const next = event.key === "ArrowDown"
          ? Math.min(activeIndex + 1, suppliers.length - 1)
          : activeIndex < 0 ? suppliers.length - 1 : Math.max(activeIndex - 1, 0);
        moveTo(next);
      }
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      if (activeOption) select(activeOption);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full max-w-[360px]"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
          inputRef.current?.focus({ preventScroll: true });
        }
      }}>
      <div className="relative">
        <input ref={inputRef} id={id} role="combobox" type="text" autoComplete="off"
          aria-autocomplete="list" aria-expanded={open} aria-haspopup="listbox"
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={activeOption ? `${listboxId}-${activeOption.id}` : undefined}
          aria-labelledby={labelledBy} aria-describedby={describedBy}
          aria-invalid={invalid || undefined} aria-required="true"
          value={open ? search : selection} placeholder="Buscar proveedor"
          onFocus={show} onClick={show} onKeyDown={handleKeyDown}
          onChange={(event) => {
            setSearch(event.target.value);
            setActiveId(null);
            setOpen(true);
          }}
          className={`relative z-0 block h-11 w-full border bg-white pl-3 pr-9 text-sm outline-none focus:z-10 focus:ring-1 ${joined ? "rounded-t-[5px] rounded-b-none" : "rounded-[5px]"} ${invalid ? "border-red-600 focus:border-red-600 focus:ring-red-600" : "border-[#878A92] focus:border-brand-primary focus:ring-brand-primary"}`} />
        <button type="button" tabIndex={-1} aria-label={open ? "Cerrar proveedores" : "Mostrar proveedores"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (open) close();
            else { show(); inputRef.current?.focus({ preventScroll: true }); }
          }} className="absolute inset-y-0 right-0 z-10 flex w-9 items-center justify-center text-[#4A4A4A]">
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {open && <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-md border border-[#D0D5DD] bg-white shadow-lg">
        {value && <p className="border-b border-[#EEEEEE] px-3 py-2 text-xs text-[#6B6F78]">Seleccionado: {selection}</p>}
        <ul ref={listRef} id={listboxId} role="listbox" aria-label="Proveedores" aria-busy={loading || loadingMore}
          className="max-h-52 overflow-y-auto">
          {!loading && suppliers.map((supplier) => (
            <li key={supplier.id} id={`${listboxId}-${supplier.id}`} role="option" tabIndex={-1}
              aria-selected={supplier.id === value}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(supplier)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(supplier); }
              }}
              className={`flex cursor-pointer items-center justify-between gap-3 border-b border-[#EEEEEE] px-3 py-3 text-sm last:border-b-0 hover:bg-[#F5F7FA] ${activeOption?.id === supplier.id ? "bg-[#F5F7FA]" : ""}`}>
              <span className="min-w-0 break-words">{supplier.provider}</span>
              {supplier.id === value && <Check size={16} aria-hidden="true" className="shrink-0" />}
            </li>
          ))}
        </ul>
        {loading ? <p role="status" className="px-3 py-3 text-sm text-[#6B6F78]">Buscando proveedores...</p>
          : error ? <div className="px-3 py-3">
            <p role="alert" className="text-xs text-red-600">{error}</p>
            <button type="button" onClick={() => { retry(); inputRef.current?.focus({ preventScroll: true }); }}
              className="mt-2 text-sm font-medium text-brand-primary underline">Reintentar</button>
          </div>
          : suppliers.length === 0 ? <p role="status" className="px-3 py-3 text-sm text-[#6B6F78]">No se encontraron proveedores.</p>
          : hasMore && <button type="button" onClick={() => { loadMore(); inputRef.current?.focus({ preventScroll: true }); }} disabled={loadingMore}
            className="w-full border-t border-[#EEEEEE] px-3 py-3 text-sm font-medium text-brand-primary hover:bg-[#F5F7FA] disabled:cursor-wait">
            {loadingMore ? "Cargando más proveedores..." : "Cargar más resultados"}
          </button>}
      </div>}
    </div>
  );
}
