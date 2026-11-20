"use client";

import { Inbox, Plus } from "lucide-react";
import { useRouter } from "next/navigation";

export function ProductsEmptyState() {
  const router = useRouter();

  return (
    <div
      className="flex min-h-[420px] flex-col items-center justify-center px-6 py-16 text-center"
      role="status"
      aria-live="polite"
    >
      <Inbox
        size={64}
        strokeWidth={1.5}
        className="mb-4 text-brand-primary"
        aria-hidden="true"
      />

      <h2 className="text-base font-semibold text-gray-900">
        No hay productos aún.
      </h2>

      <p className="mt-1 max-w-sm text-sm text-gray-500">
        Agrega tu primer producto para comenzar a gestionar el catálogo.
      </p>

      <button
        type="button"
        onClick={() => router.push("/productos/publicar")}
        className="mt-5 inline-flex h-11 items-center gap-2 rounded-lg bg-brand-primary px-6 text-sm font-medium text-white transition-colors hover:bg-brand-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
      >
        <Plus
          size={16}
          aria-hidden="true"
        />

        Agregar producto
      </button>
    </div>
  );
}
