"use client";

interface CheckoutErrorDialogProps {
  open: boolean;
  message: string;
  onAccept: () => void;
}

export default function CheckoutErrorDialog({
  open,
  message,
  onAccept,
}: CheckoutErrorDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 px-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onAccept();
        }
      }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="checkout-error-title"
        aria-describedby="checkout-error-message"
        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
      >
        <h2
          id="checkout-error-title"
          className="text-lg font-semibold text-gray-900"
        >
          Revisa la información
        </h2>

        <p
          id="checkout-error-message"
          className="mt-3 text-sm leading-6 text-gray-600"
        >
          {message}
        </p>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            autoFocus
            onClick={onAccept}
            className="rounded-md bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-brand-primary focus:ring-offset-2"
          >
            Aceptar
          </button>
        </div>
      </section>
    </div>
  );
}
