"use client";

import { useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

export default function AccountDeletionSection() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"information" | "confirmation">("information");
  const [acknowledged, setAcknowledged] = useState(false);

  function openDialog() {
    setStep("information");
    setAcknowledged(false);
    dialogRef.current?.showModal();
  }

  return (
    <section
      aria-labelledby="account-administration-title"
      className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm"
    >
      <h2 id="account-administration-title" className="text-lg font-bold text-stone-900">
        Administración de cuenta
      </h2>
      <p className="mt-2 text-sm text-stone-500">
        Puedes solicitar la eliminación de tu cuenta si ya no deseas utilizar nuestros servicios.
      </p>
      <button
        type="button"
        onClick={openDialog}
        className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-red-600 px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
      >
        Eliminar mi cuenta
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby="account-deletion-title"
        aria-describedby="account-deletion-description"
        onClose={() => {
          setStep("information");
          setAcknowledged(false);
        }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-2xl border border-stone-200 bg-white p-6 text-stone-900 shadow-2xl backdrop:bg-stone-900/60 backdrop:backdrop-blur-xs"
      >
        <TriangleAlert className="mb-4 size-7 text-red-600" aria-hidden="true" />
        <h2 id="account-deletion-title" className="text-lg font-bold sm:text-xl">
          {step === "information" ? "¿Deseas eliminar tu cuenta?" : "Confirmación de eliminación"}
        </h2>
        <div id="account-deletion-description" className="mt-3 space-y-3 text-sm leading-6 text-stone-600">
          <p>
            Perderás acceso a tu cuenta y perfil. Tus compras anteriores permanecerán registradas.
          </p>
          <p>
            Si tienes pedidos pendientes, continuarán procesándose y recibirás novedades por correo.
          </p>
        </div>

        {step === "confirmation" && (
          <>
            <p id="account-deletion-unavailable" role="status" className="mt-4 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm leading-6 text-stone-600">
              Esta opción estará disponible próximamente. Tu cuenta sigue activa.
            </p>
            <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm leading-6 text-stone-700">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                className="mt-1 size-4 shrink-0 accent-brand-primary"
              />
              Entiendo que perderé acceso a mi cuenta y que mis compras se conservarán.
            </label>
          </>
        )}

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 transition hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
          >
            Cancelar
          </button>
          {step === "information" ? (
            <button
              type="button"
              onClick={() => setStep("confirmation")}
              className="min-h-11 rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-brand-text-claro transition hover:bg-brand-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            >
              Aceptar
            </button>
          ) : (
            <button
              type="button"
              disabled
              aria-describedby="account-deletion-unavailable"
              className="min-h-11 cursor-not-allowed rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white opacity-50"
            >
              Eliminar definitivamente
            </button>
          )}
        </div>
      </dialog>
    </section>
  );
}
