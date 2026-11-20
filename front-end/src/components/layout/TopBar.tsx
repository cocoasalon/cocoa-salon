import Link from "next/link";

export default function TopBar() {
  return (
    <div className="border-b border-brand-info-footer-border/40 bg-brand-info-footer text-brand-text-claro">
      <div className="mx-auto flex min-h-[54px] max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-3 sm:flex-nowrap sm:px-6 lg:pr-14">
        <p className="text-xs font-semibold leading-5 sm:text-sm">
          Reserva tu cita en línea hoy! Horarios: Lun-Sáb |{" "}
          <a
            href="tel:+50361094705"
            className="whitespace-nowrap transition hover:text-brand-info-footer-text focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-info-footer-text"
          >
            (503) 6109 - 4705
          </a>
        </p>
        <Link
          href="/productos"
          className="inline-flex min-h-8 shrink-0 items-center justify-center rounded-[3px] bg-brand-info-footer-text px-4 py-2 text-xs font-medium text-brand-info-footer transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-info-footer-text"
        >
          Comprar ahora
        </Link>
      </div>
    </div>
  );
}

