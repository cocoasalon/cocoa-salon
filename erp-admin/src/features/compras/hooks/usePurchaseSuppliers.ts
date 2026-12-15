"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { getProveedores } from "@/features/proveedores/services/getProveedores";
import type { Proveedor } from "@/features/proveedores/types/proveedor.types";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";

const SUPPLIERS_PAGE_SIZE = 20;
const SUPPLIERS_SEARCH_DELAY_MS = 300;

export interface UsePurchaseSuppliersResult {
  suppliers: readonly Proveedor[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => void;
  retry: () => void;
}

interface SuppliersState {
  search: string;
  suppliers: Proveedor[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
}

interface SearchSession {
  search: string;
  disposed: boolean;
  loadMore: () => void;
  retry: () => void;
}

function initialState(search: string): SuppliersState {
  return {
    search,
    suppliers: [],
    loading: true,
    loadingMore: false,
    error: null,
    hasMore: false,
  };
}

export function usePurchaseSuppliers(search: string): UsePurchaseSuppliersResult {
  const query = search.trim();
  const [state, setState] = useState<SuppliersState>(() => initialState(query));
  const sessionRef = useRef<SearchSession | null>(null);
  const debounce = useDebouncedCallback();

  useEffect(() => {
    // Replaying an effect in Strict Mode also loads the initial page immediately.
    const initialSearch = !sessionRef.current || sessionRef.current.search === query;
    const session: SearchSession = {
      search: query,
      disposed: false,
      loadMore: () => undefined,
      retry: () => undefined,
    };
    sessionRef.current = session;

    let inFlight = false;
    let currentPage = 0;
    let totalPages = 0;
    let failedPage: number | null = null;

    const requestPage = async (page: number) => {
      if (session.disposed || inFlight) return;
      inFlight = true;
      failedPage = null;
      setState((current) => ({
        ...(page === 1 ? initialState(query) : current),
        loading: page === 1,
        loadingMore: page > 1,
        error: null,
      }));

      try {
        const result = await getProveedores({
          search: query,
          page,
          limit: SUPPLIERS_PAGE_SIZE,
        });

        if (session.disposed) return;
        currentPage = page;
        totalPages = result.pagination.totalPages;
        setState((current) => {
          const suppliers = new Map(
            (page === 1 ? [] : current.suppliers).map((supplier) => [supplier.id, supplier]),
          );
          for (const supplier of result.data) suppliers.set(supplier.id, supplier);
          return {
            search: query,
            suppliers: [...suppliers.values()],
            loading: false,
            loadingMore: false,
            error: null,
            hasMore: currentPage < totalPages,
          };
        });
      } catch (requestError) {
        if (session.disposed) return;
        failedPage = page;
        setState((current) => ({
          ...current,
          loading: false,
          loadingMore: false,
          error: requestError instanceof Error
            ? requestError.message
            : "No se pudieron cargar los proveedores.",
        }));
      } finally {
        inFlight = false;
      }
    };

    session.loadMore = () => {
      if (currentPage > 0 && currentPage < totalPages && failedPage === null) {
        void requestPage(currentPage + 1);
      }
    };
    session.retry = () => {
      if (failedPage !== null) void requestPage(failedPage);
    };

    // Clear the old search immediately; only the request waits for the debounce.
    void Promise.resolve().then(() => {
      if (session.disposed) return;
      setState(initialState(query));
      if (initialSearch) void requestPage(1);
    });
    const cancelSearch = initialSearch
      ? undefined
      : debounce(() => { void requestPage(1); }, SUPPLIERS_SEARCH_DELAY_MS);

    return () => {
      session.disposed = true;
      cancelSearch?.();
    };
  }, [debounce, query]);

  const loadMore = useCallback(() => {
    const session = sessionRef.current;
    if (session?.search === query && !session.disposed) session.loadMore();
  }, [query]);
  const retry = useCallback(() => {
    const session = sessionRef.current;
    if (session?.search === query && !session.disposed) session.retry();
  }, [query]);

  // Hide the previous query even before its effect cleanup runs.
  const currentSearch = state.search === query;
  return {
    suppliers: currentSearch ? state.suppliers : [],
    loading: !currentSearch || state.loading,
    loadingMore: currentSearch && state.loadingMore,
    error: currentSearch ? state.error : null,
    hasMore: currentSearch && state.hasMore,
    loadMore,
    retry,
  };
}
