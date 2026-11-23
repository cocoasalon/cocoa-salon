"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, ChevronDown, Heart, LogOut, ShoppingCart, Truck, UserRound } from "lucide-react";

const links = [
  { href: "/cuenta", label: "Cuenta", icon: UserRound },
  { href: "/cuenta/pedidos", label: "Pedidos", icon: ShoppingCart },
  { href: "/cuenta/favoritos", label: "Favoritos", icon: Heart },
  { href: "/cuenta/direcciones", label: "Direcciones", icon: Truck },
  { href: "/cuenta/notificaciones", label: "Notificaciones", icon: Bell },
];

type Props = { onLogout?: () => void };

export function PortalNavigation({ onLogout }: Props) {
  const pathname = usePathname();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const originRef = useRef<HTMLButtonElement>(null);

  const isActive = (href: string) => href === "/cuenta"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
  const activeLabel = links.find(({ href }) => isActive(href))?.label ?? "Mi cuenta";

  useEffect(() => {
    if (!confirmOpen) return;
    cancelRef.current?.focus();

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !isLoggingOut) {
        event.preventDefault();
        setConfirmOpen(false);
        requestAnimationFrame(() => originRef.current?.focus());
      }

      if (event.key === "Tab") {
        const first = cancelRef.current;
        const last = confirmRef.current;
        if (!first || !last) return;

        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [confirmOpen, isLoggingOut]);

  const openConfirmation = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (isLoggingOut) return;
    originRef.current = event.currentTarget;
    setConfirmOpen(true);
  };

  const cancelLogout = () => {
    if (isLoggingOut) return;
    setConfirmOpen(false);
    requestAnimationFrame(() => originRef.current?.focus());
  };

  const confirmLogout = () => {
    if (isLoggingOut || !onLogout) return;
    setIsLoggingOut(true);
    onLogout();
  };

  const navigation = (
    <nav aria-label="Portal del cliente" className="space-y-2 text-sm text-[#4A4A4A]">
      {links.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} aria-current={isActive(href) ? "page" : undefined}
          className={`flex min-h-11 items-center gap-3 rounded-md border-l-[5px] px-4 py-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary ${isActive(href) ? "border-brand-on-primary bg-brand-primary-soft font-medium text-brand-text-oscuro" : "border-transparent hover:bg-brand-primary-soft"}`}>
          <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />{label}
        </Link>
      ))}
      <button type="button" onClick={openConfirmation} disabled={!onLogout || isLoggingOut}
        className="flex min-h-11 w-full items-center gap-3 rounded-md border-l-[5px] border-transparent px-4 py-3 text-left hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-brand-primary disabled:cursor-not-allowed disabled:text-gray-400">
        <LogOut className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />Cerrar sesión
      </button>
    </nav>
  );

  return (
    <aside className="self-start lg:sticky lg:top-36 lg:pt-10">
      <div className="hidden lg:block">{navigation}</div>
      <details key={pathname} className="rounded-lg border border-[#E1E5ED] bg-white lg:hidden">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium text-[#4A4A4A]">
          Mi cuenta · {activeLabel}<ChevronDown className="h-4 w-4" aria-hidden="true" />
        </summary>
        <div className="border-t border-[#E1E5ED] p-2">{navigation}</div>
      </details>

      {confirmOpen && typeof document !== "undefined" && createPortal((
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isLoggingOut) cancelLogout();
          }}>
          <section role="dialog" aria-modal="true" aria-labelledby="logout-title"
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 id="logout-title" className="text-lg font-semibold text-[#303030]">
              ¿Quieres cerrar tu sesión?
            </h2>
            <p className="mt-2 text-sm text-[#666]">
              Tendrás que iniciar sesión nuevamente para acceder a tu cuenta.
            </p>
            <div className="mt-6 flex flex-col-reverse justify-end gap-3 sm:flex-row">
              <button ref={cancelRef} type="button" onClick={cancelLogout}
                disabled={isLoggingOut}
                className="min-h-11 rounded-md border border-slate-300 px-5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary disabled:opacity-50">
                Cancelar
              </button>
              <button ref={confirmRef} type="button" onClick={confirmLogout}
                disabled={isLoggingOut}
                className="min-h-11 rounded-md bg-brand-primary px-5 text-sm font-semibold text-brand-text-claro hover:bg-brand-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary disabled:cursor-not-allowed disabled:opacity-60">
                {isLoggingOut ? "Cerrando sesión..." : "Cerrar sesión"}
              </button>
            </div>
          </section>
        </div>
      ), document.body)}
    </aside>
  );
}

