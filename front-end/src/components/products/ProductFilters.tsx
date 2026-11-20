"use client";

import type { ProductCategory } from "@/types/products/product.types";
import { SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";

export type ProductFilterValues = {
  search: string; categoryId: string; brand: string; gender: string; size: string;
  minPrice: string; maxPrice: string; availability: string; hasDiscount: string;
  sortBy: string; order: string;
};

const brands = ["Firenze", "Yellow", "Truss", "Mary Kay", "Victoria Secret", "Guess"];
const DEFAULT_MAX_PRICE = 500;

export default function ProductFilters({ initialFilters }: {
  categories: ProductCategory[];
  initialFilters: ProductFilterValues;
}) {
  const router = useRouter();
  const [filters, setFilters] = useState(initialFilters);
  const [mobileOpen, setMobileOpen] = useState(false);
  const priceLimit = Math.max(DEFAULT_MAX_PRICE, Number(initialFilters.maxPrice) || 0, Number(initialFilters.minPrice) || 0);
  const minPrice = Number(filters.minPrice) || 0;
  const maxPrice = filters.maxPrice ? Number(filters.maxPrice) : priceLimit;
  const availableBrands = initialFilters.brand && !brands.includes(initialFilters.brand)
    ? [...brands, initialFilters.brand] : brands;

  const applyFilters = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = new URLSearchParams(window.location.search);
    query.set("page", "1");
    if (!query.has("limit")) query.set("limit", "12");
    Object.entries(filters).forEach(([key, value]) => {
      if (value) query.set(key, value);
      else query.delete(key);
    });
    router.replace(`/productos?${query.toString()}`);
    setMobileOpen(false);
  };

  const controls = (
    <form onSubmit={applyFilters} className="rounded-2xl border border-[#efede8] bg-white px-6 py-7 text-[#302017]">
      <p className="border-b border-[#eee9df] pb-2 text-xs font-medium uppercase text-[#6b7280]">Filtros</p>

      <fieldset className="mt-4">
        <legend className="font-sans text-sm font-semibold">Marca</legend>
        <div className="mt-3 space-y-3.5">
          {availableBrands.map((brand) => (
            <label key={brand} className="flex cursor-pointer items-center gap-2 text-xs leading-5">
              <input
                type="checkbox"
                checked={filters.brand === brand}
                onChange={() => setFilters((current) => ({ ...current, brand: current.brand === brand ? "" : brand }))}
                className="h-4 w-4 shrink-0 cursor-pointer rounded border border-[#9ca3af] accent-[var(--theme-color-filter-accent)]"
              />
              {brand}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-10 border-t border-[#eee9df] pt-5">
        <legend className="sr-only">Rango de precio</legend>
        <p className="text-sm font-semibold">Precio</p>
        <div className="relative mt-6 h-6">
          <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-[var(--theme-color-filter-accent)]" />
          <input
            aria-label="Precio mínimo"
            type="range"
            min={0}
            max={priceLimit}
            step={1}
            value={minPrice}
            onChange={(event) => {
              const value = Math.min(Number(event.target.value), maxPrice);
              setFilters((current) => ({ ...current, minPrice: value === 0 ? "" : String(value) }));
            }}
            className="product-price-range absolute inset-0 z-10 w-full"
          />
          <input
            aria-label="Precio máximo"
            type="range"
            min={0}
            max={priceLimit}
            step={1}
            value={maxPrice}
            onChange={(event) => {
              const value = Math.max(Number(event.target.value), minPrice);
              setFilters((current) => ({ ...current, maxPrice: value === priceLimit ? "" : String(value) }));
            }}
            className="product-price-range absolute inset-0 z-20 w-full"
          />
        </div>
        <div className="mt-1 flex justify-between gap-2 text-[11px] tabular-nums">
          {minPrice > 0 ? <output className="rounded-md bg-[var(--theme-color-filter-accent)] px-3 py-1.5 text-white">${minPrice.toFixed(2)}</output> : <span />}
          <output className="rounded-md bg-[var(--theme-color-filter-label)] px-3 py-1.5 text-white">${maxPrice.toFixed(2)}</output>
        </div>
      </fieldset>

      <button type="submit" className="mx-auto mt-11 flex min-h-[42px] w-full max-w-[176px] items-center justify-center rounded-lg border border-[var(--theme-color-filter-accent)] bg-gradient-to-br from-[var(--theme-color-filter-accent)] to-[var(--theme-color-filter-label)] px-4 text-xs font-bold text-white transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-4">
        Aplicar filtro
      </button>
    </form>
  );

  return (
    <>
      <button type="button" onClick={() => setMobileOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#efede8] py-3 font-semibold md:hidden">
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />Filtros
      </button>
      <aside aria-label="Filtros de productos" className="sticky top-[165px] hidden min-w-0 self-start md:block">{controls}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-[70] bg-black/30 md:hidden" onMouseDown={(event) => event.target === event.currentTarget && setMobileOpen(false)}>
          <aside aria-label="Filtros de productos" className="ml-auto h-full w-[min(90vw,360px)] overflow-y-auto bg-white p-6">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="font-sans text-lg font-bold">Filtros</h2>
              <button type="button" onClick={() => setMobileOpen(false)} aria-label="Cerrar filtros"><X /></button>
            </div>
            {controls}
          </aside>
        </div>
      )}
    </>
  );
}
