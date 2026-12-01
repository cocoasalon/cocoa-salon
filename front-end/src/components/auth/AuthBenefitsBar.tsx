import {
  Headphones,
  RefreshCcw,
  ShieldCheck,
  Truck,
} from "lucide-react";

const authBenefits = [
  [Truck, "Env\u00EDos gratis en compras +$50"],
  [RefreshCcw, "Devoluciones hasta 30 d\u00EDas"],
  [ShieldCheck, "Pago 100% seguro"],
  [Headphones, "Atenci\u00F3n personal"],
] as const;

interface AuthBenefitsBarProps {
  tone?: "info" | "primary";
}

export function AuthBenefitsBar({ tone = "info" }: AuthBenefitsBarProps) {
  const [FirstIcon, firstLabel] = authBenefits[0];
  return (
    <div
      className={`hidden lg:block ${tone === "primary" ? "bg-brand-primary text-brand-text-claro" : "bg-brand-info-footer text-brand-info-footer-text"}`}
    >
      <div className="benefits-carousel-viewport mx-auto w-full max-w-[1440px] overflow-hidden lg:px-8">
      <ul className="benefits-carousel-track flex w-full lg:grid lg:grid-cols-4">
        {authBenefits.map(([Icon, label]) => (
          <li
            key={label}
            className="flex min-h-11 w-full shrink-0 snap-start items-center justify-center gap-2 px-4 py-3 text-center text-xs font-semibold lg:w-auto lg:px-0 lg:gap-3"
          >
            <Icon
              className="h-4 w-4 shrink-0 lg:h-[18px] lg:w-[18px]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <span>{label}</span>
          </li>
        ))}
        <li aria-hidden="true" className="flex min-h-11 w-full shrink-0 items-center justify-center gap-2 px-4 py-3 text-center text-xs font-semibold lg:hidden">
          <FirstIcon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
          <span>{firstLabel}</span>
        </li>
      </ul>
      </div>
    </div>
  );
}

