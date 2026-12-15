"use client";

import { useEffect, useRef, useState } from "react";
import { getInventory, getInventoryById } from "@/features/inventario/services/inventory.service";
import { mapInventoryToProductView } from "@/features/productos/mappers/inventory-product.mapper";
import type { InventoryProductView } from "@/features/productos/types/product-form.types";

export function useInventorySelection(refreshKey = 0) {
  const [search, setSearchState] = useState("");
  const [results, setResults] = useState<InventoryProductView[]>([]);
  const [selectedInventory, setSelectedInventory] = useState<InventoryProductView | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const searchRequest = useRef(0);
  const selectionRequest = useRef(0);
  const selectionSession = useRef({ disposed: false });

  const clearSelection = () => {
    selectionRequest.current++;
    setSelectedInventory(null);
    setIsSelecting(false);
  };

  const setSearch = (value: string) => {
    searchRequest.current++;
    clearSelection();
    setResults([]);
    setError(null);
    setHasSearched(false);
    setIsSearching(value.trim().length >= 2);
    setSearchState(value);
  };

  // A successful creation or a concurrent duplicate invalidates the old selection.
  useEffect(() => {
    const session = { disposed: false };
    selectionSession.current = session;
    selectionRequest.current++;
    void Promise.resolve().then(() => {
      if (session.disposed) return;
      setSelectedInventory(null);
      setIsSelecting(false);
    });
    return () => {
      session.disposed = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    const query = search.trim();
    const currentRequest = ++searchRequest.current;
    let disposed = false;
    const isCurrent = () => !disposed && currentRequest === searchRequest.current;
    void Promise.resolve().then(() => {
      if (!isCurrent()) return;
      setResults([]);
      setError(null);
      setHasSearched(false);
      setIsSearching(query.length >= 2);
    });
    const timer = query.length < 2 ? undefined : window.setTimeout(async () => {
      try {
        const response = await getInventory({ search: query, page: 1, limit: 10 });
        if (!isCurrent()) return;
        setResults(response.data.flatMap((inventory) => {
          if (!inventory || typeof inventory.id !== "string" || typeof inventory.productName !== "string") return [];
          return [mapInventoryToProductView({ ...inventory, details: [] })];
        }));
        setHasSearched(true);
      } catch (caughtError) {
        if (!isCurrent()) return;
        setResults([]);
        setHasSearched(true);
        setError(getInventoryErrorMessage(caughtError));
      } finally {
        if (isCurrent()) setIsSearching(false);
      }
    }, 400);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [search, refreshKey]);

  const selectInventory = async (inventoryId: string): Promise<boolean> => {
    const result = results.find((item) => item.inventoryId === inventoryId);
    // Do not request details for blocked, stale or unknown search results.
    if (!result || result.canPublish === false || result.inventoryStatus === "OUT_OF_STOCK") return false;
    const currentRequest = ++selectionRequest.current;
    const session = selectionSession.current;
    const isCurrent = () => !session.disposed && currentRequest === selectionRequest.current;
    searchRequest.current++;
    setSelectedInventory(null);
    setIsSearching(false);
    setIsSelecting(true);
    setError(null);
    try {
      const response = await getInventoryById(inventoryId);
      if (!isCurrent()) return false;
      if (!response.data) throw new Error(INVENTORY_UNAVAILABLE_MESSAGE);
      const inventory = mapInventoryToProductView(response.data);
      if (inventory.canPublish === false) {
        setResults((current) => current.map((item) => item.inventoryId === inventoryId
          ? { ...item, canPublish: false } : item));
        setError("Este producto ya está registrado en el catálogo. Selecciona otro producto del inventario.");
        return false;
      }
      if (inventory.inventoryStatus === "OUT_OF_STOCK") {
        setError("El inventario seleccionado no tiene stock disponible.");
        return false;
      }
      setSelectedInventory(inventory);
      setResults([]);
      setSearchState("");
      setHasSearched(false);
      return true;
    } catch (caughtError) {
      if (isCurrent()) setError(getInventoryErrorMessage(caughtError));
      return false;
    } finally {
      if (isCurrent()) setIsSelecting(false);
    }
  };

  return { search, results, selectedInventory, isLoading: isSearching || isSelecting,
    error, hasSearched, setSearch, selectInventory, clearSelection };
}

const INVENTORY_UNAVAILABLE_MESSAGE =
  "No pudimos consultar el inventario en este momento. Intenta nuevamente.";

function getInventoryErrorMessage(error: unknown): string {
  if (!(error instanceof Error) || /Cannot read properties|undefined|null/.test(error.message)) {
    return INVENTORY_UNAVAILABLE_MESSAGE;
  }
  return error.message;
}
