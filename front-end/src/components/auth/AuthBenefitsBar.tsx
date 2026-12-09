interface AuthBenefitsBarProps {
  tone?: "info" | "primary";
}

export function AuthBenefitsBar({ tone = "info" }: AuthBenefitsBarProps) {
  return (
    <div
      className={`hidden lg:block ${tone === "primary" ? "bg-brand-primary text-brand-text-claro" : "bg-brand-info-footer text-brand-info-footer-text"}`}
    >
      <p className="mx-auto flex min-h-11 max-w-[1440px] items-center px-8 py-3 text-sm font-semibold text-white">
        Reserva tu cita en línea hoy! Horarios: Lun-Sáb | (503) 6109 - 4705
      </p>
    </div>
  );
}
