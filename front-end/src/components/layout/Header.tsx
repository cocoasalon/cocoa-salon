"use client";

import {
  AUTH_SESSION_CHANGED_EVENT,
  hasActiveSession,
  clearAuthSession,
  readSessionUser,
} from "@/lib/auth-session";
import {
  Bell,
  ChevronDown,
  Heart,
  House,
  LayoutGrid,
  LogOut,
  LogIn,
  Menu,
  Search,
  ShoppingCart,
  User,
  UserPlus,
  UserRound,
  Truck,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  usePathname,
  useRouter,
} from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { MiniCart } from "@/components/cart/MiniCart";
import { AuthBenefitsBar } from "@/components/auth/AuthBenefitsBar";
import Logo from "@/components/brand/Logo";
import { logoutUser } from "@/services/auth/auth.service";
import { useCart } from "@/hooks/cart/useCart";
import { useCart as useCartContext } from "@/contexts/CartContext";
import { usePublicCategories } from "@/hooks/categories/usePublicCategories";

const mobileNavRow =
  "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-brand-navbar-hover focus-visible:outline-2 focus-visible:outline-brand-primary";
const activeMobileNavRow = "bg-brand-navbar-hover font-semibold text-brand-primary";
const SEARCH_DELAY_MS = 600;

export default function Header() {
  const pathname = usePathname();
  const router = useRouter();

  const accountRef =
    useRef<HTMLDivElement>(null);

  const categoriesRef =
    useRef<HTMLDivElement>(null);

  const [
    mobileOpen,
    setMobileOpen,
  ] = useState(false);

  const [
    mobileCategoriesOpen,
    setMobileCategoriesOpen,
  ] = useState(false);

  const [
    categoriesOpen,
    setCategoriesOpen,
  ] = useState(false);

  const [
    accountOpen,
    setAccountOpen,
  ] = useState(false);

  const { cartOpen, openCart, closeCart } = useCartContext();

  const [
    authenticated,
    setAuthenticated,
  ] = useState(false);

  const [
    userName,
    setUserName,
  ] = useState("Mi cuenta");

  const [mobileLogoutConfirmOpen, setMobileLogoutConfirmOpen] = useState(false);
  const [
    search,
    setSearch,
  ] = useState("");
  const searchTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => window.clearTimeout(searchTimer.current);
  }, [pathname]);

  const {
    categories,
    isLoading: categoriesLoading,
    hasError: categoriesError,
  } = usePublicCategories();

  const {
    items,
    totalItems,
    subtotal,
    discountTotal,
    total,
    removeFromCart,
  } = useCart();

  useEffect(() => {
    const sync = () => {
      const user =
        readSessionUser() as
          | Record<string, unknown>
          | null;

      setAuthenticated(
        hasActiveSession(),
      );

      setUserName(
        String(
          user?.nombre ??
            user?.name ??
            user?.fullName ??
            "Mi cuenta",
        ),
      );
    };

    sync();

    window.addEventListener(
      "storage",
      sync,
    );

    window.addEventListener(
      AUTH_SESSION_CHANGED_EVENT,
      sync,
    );

    return () => {
      window.removeEventListener(
        "storage",
        sync,
      );

      window.removeEventListener(
        AUTH_SESSION_CHANGED_EVENT,
        sync,
      );
    };
  }, [pathname]);

  useEffect(() => {
    document.body.style.overflow =
      mobileOpen
        ? "hidden"
        : "";

    return () => {
      document.body.style.overflow =
        "";
    };
  }, [mobileOpen]);

  useEffect(() => {
    const close = (
      event: MouseEvent,
    ) => {
      const target =
        event.target as Node;

      if (
        accountRef.current &&
        !accountRef.current.contains(
          target,
        )
      ) {
        setAccountOpen(false);
      }

      if (
        categoriesRef.current &&
        !categoriesRef.current.contains(
          target,
        )
      ) {
        setCategoriesOpen(false);
      }
    };

    document.addEventListener(
      "mousedown",
      close,
    );

    return () =>
      document.removeEventListener(
        "mousedown",
        close,
      );
  }, []);

  const closeMobileMenu = () => {
    window.clearTimeout(searchTimer.current);
    setMobileOpen(false);
    setMobileCategoriesOpen(false);
  };

  const runSearch = (text: string, fromMobileMenu: boolean) => {
    window.clearTimeout(searchTimer.current);
    if (fromMobileMenu) closeMobileMenu();

    const isCatalog = pathname === "/productos";
    const params = new URLSearchParams(isCatalog ? window.location.search : "");
    const query = text.trim();
    if (query) params.set("search", query);
    else params.delete("search");
    params.delete("page");

    const queryString = params.toString();
    const href = queryString ? `/productos?${queryString}` : "/productos";
    if (isCatalog) router.replace(href, { scroll: false });
    else router.push(href);
  };

  const scheduleSearch = (text: string, fromMobileMenu = false) => {
    setSearch(text);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(
      () => runSearch(text, fromMobileMenu),
      SEARCH_DELAY_MS,
    );
  };

  const submitSearch = (event: FormEvent, fromMobileMenu = false) => {
    event.preventDefault();
    runSearch(search, fromMobileMenu);
  };

  const handleMobileLogout = () => {
    void logoutUser().catch(() => undefined);
    clearAuthSession();
    setMobileLogoutConfirmOpen(false);
    closeMobileMenu();
    router.replace("/");
  };

  const mobileAccountLinks = [
    { href: "/cuenta", label: "Cuenta", icon: UserRound },
    { href: "/cuenta/pedidos", label: "Pedidos", icon: ShoppingCart },
    { href: "/cuenta/favoritos", label: "Favoritos", icon: Heart },
    { href: "/cuenta/direcciones", label: "Direcciones", icon: Truck },
    { href: "/cuenta/notificaciones", label: "Notificaciones", icon: Bell },
  ];
  const closeCategoryMenus = () => {
    setCategoriesOpen(false);
    setMobileCategoriesOpen(false);
    setMobileOpen(false);
  };

  const categoryLinks = (
    <>
      <Link
        href="/productos"
        onClick={
          closeCategoryMenus
        }
        className="block rounded-md px-4 py-2 text-sm font-semibold hover:bg-brand-navbar-hover"
      >
        Todos los productos
      </Link>

      {categoriesLoading ? (
        <p className="px-4 py-2 text-sm text-slate-500">
          Cargando categorías...
        </p>
      ) : categoriesError ? (
        <p className="max-w-64 px-4 py-2 text-sm leading-5 text-red-600">
          No pudimos conectarnos
          al servidor. Inténtalo
          más tarde.
        </p>
      ) : categories.length ===
        0 ? (
        <p className="px-4 py-2 text-sm text-slate-500">
          No hay categorías
          disponibles.
        </p>
      ) : (
        categories.map(
          (category) => (
            <Link
              key={category.id}
              href={`/productos?categoryId=${category.id}`}
              onClick={
                closeCategoryMenus
              }
              className="block rounded-md px-4 py-2 text-sm hover:bg-brand-navbar-hover"
            >
              {category.name}
            </Link>
          ),
        )
      )}
    </>
  );

  return (
    <header className="sticky top-0 z-50 border-b border-brand-navbar-border bg-brand-navbar text-brand-navbar-text">
      <AuthBenefitsBar />

      <div className="mx-auto flex h-[76px] max-w-[1440px] items-center gap-5 px-5 sm:px-8 lg:gap-10">
        <button
          type="button"
          className="lg:hidden"
          onClick={() =>
            setMobileOpen(true)
          }
          aria-label="Abrir menú"
        >
          <Menu className="h-5 w-5" />
        </button>

        <Logo placement="store_header" priority />

        <div
          ref={categoriesRef}
          className="relative hidden lg:block"
        >
          <button
            type="button"
            className="flex items-center gap-3 px-3 py-2 text-sm"
            onClick={() =>
              setCategoriesOpen(
                (value) =>
                  !value,
              )
            }
            aria-expanded={
              categoriesOpen
            }
          >
            Categorías

            <ChevronDown className="h-4 w-4" />
          </button>

          {categoriesOpen ? (
            <div className="absolute left-0 top-12 min-w-56 rounded-lg border border-brand-navbar-border bg-brand-navbar p-2 shadow-[0_10px_30px_rgba(15,23,42,0.12)]">
              {categoryLinks}
            </div>
          ) : null}
        </div>

        <form
          onSubmit={submitSearch}
          className="ml-auto hidden w-full max-w-sm items-center rounded border border-brand-navbar-text px-3 text-brand-navbar-text transition focus-within:border-brand-primary focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-primary md:flex"
        >
          <Search className="h-4 w-4 text-brand-navbar-text" />

          <input
            value={search}
            onChange={(event) => scheduleSearch(event.target.value)}
            className="h-10 w-full bg-transparent px-2 text-sm text-brand-navbar-text outline-none placeholder:text-brand-navbar-text/60 focus:outline-none focus-visible:outline-none focus-visible:ring-0"
            placeholder="Buscar Productos"
            aria-label="Buscar productos"
          />
        </form>

        <button
          type="button"
          onClick={openCart}
          aria-label={`Abrir carrito. ${totalItems} productos`}
          className="relative ml-auto rounded-full p-2 transition-colors hover:bg-brand-navbar-hover md:ml-0"
        >
          <ShoppingCart className="h-5 w-5" />

          {totalItems > 0 ? (
            <span
              className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-primary px-1 text-[10px] font-semibold text-brand-on-primary"
              aria-hidden="true"
            >
              {totalItems > 99
                ? "99+"
                : totalItems}
            </span>
          ) : null}
        </button>

        <div
          className="relative"
          ref={accountRef}
        >
          {authenticated ? (
            <Link
              href="/cuenta"
              aria-label={`Abrir cuenta de ${userName}`}
              className="flex items-center gap-2 rounded-full p-2 hover:bg-brand-navbar-hover"
            >
              <span className="rounded-full bg-brand-primary-soft p-2">
                <User
                  className="h-4 w-4"
                  aria-hidden="true"
                />
              </span>

              <span className="hidden max-w-32 truncate text-sm font-medium sm:block">
                {userName}
              </span>
            </Link>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  setAccountOpen(
                    (value) =>
                      !value,
                  )
                }
                aria-expanded={
                  accountOpen
                }
                className="flex items-center gap-1 rounded-full p-2 hover:bg-brand-navbar-hover"
                aria-label="Menú de usuario"
              >
                <User className="h-5 w-5" />

                <ChevronDown className="h-3 w-3" />
              </button>

              {accountOpen ? (
                <div className="absolute right-0 top-12 w-56 rounded-lg border border-brand-navbar-border bg-brand-navbar p-2 shadow-xl">
                  <Link
                    href="/login"
                    onClick={() =>
                      setAccountOpen(
                        false,
                      )
                    }
                    className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-brand-navbar-hover"
                  >
                    <LogIn className="h-4 w-4" />
                    Iniciar sesión
                  </Link>

                  <Link
                    href="/registro"
                    onClick={() =>
                      setAccountOpen(
                        false,
                      )
                    }
                    className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-brand-navbar-hover"
                  >
                    <UserPlus className="h-4 w-4" />
                    Registrarse
                  </Link>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {mobileOpen ? (
        <div
          className="fixed inset-0 z-[60] bg-black/30 lg:hidden"
          onMouseDown={(
            event,
          ) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              closeMobileMenu();
            }
          }}
        >
          <aside className="h-full w-[min(88vw,340px)] overflow-y-auto bg-brand-navbar p-5 text-brand-navbar-text shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <Logo placement="store_header" size="sm" />

              <button
                type="button"
                onClick={
                  closeMobileMenu
                }
                aria-label="Cerrar menú"
                className="grid size-11 place-items-center rounded-lg hover:bg-brand-navbar-hover focus-visible:outline-2 focus-visible:outline-brand-primary"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={(event) => submitSearch(event, true)}
              className="flex items-center gap-2 rounded-lg border border-brand-navbar-border bg-brand-navbar-hover px-3 transition focus-within:border-brand-primary focus-within:outline-2 focus-within:outline-brand-primary"
            >
              <Search className="size-4 shrink-0" aria-hidden="true" />

              <input
                value={search}
                onChange={(event) => scheduleSearch(event.target.value, true)}
                className="h-11 min-w-0 flex-1 bg-transparent text-base text-brand-navbar-text outline-none placeholder:text-brand-navbar-text/60"
                placeholder="Buscar productos"
                aria-label="Buscar productos"
              />
            </form>

            <nav aria-label="Menú principal" className="mt-4 space-y-1">
              <Link
                href="/"
                onClick={
                  closeMobileMenu
                }
                aria-current={pathname === "/" ? "page" : undefined}
                className={`${mobileNavRow} ${pathname === "/" ? activeMobileNavRow : ""}`}
              >
                <House className="size-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                Inicio
              </Link>

              <div>
                <button
                  type="button"
                  onClick={() =>
                    setMobileCategoriesOpen(
                      (
                        value,
                      ) =>
                        !value,
                    )
                  }
                  aria-expanded={
                    mobileCategoriesOpen
                  }
                  className={mobileNavRow}
                >
                  <LayoutGrid className="size-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                  Categorías

                  <ChevronDown
                    aria-hidden="true"
                    className={`ml-auto size-4 shrink-0 transition-transform ${
                      mobileCategoriesOpen
                        ? "rotate-180"
                        : ""
                    }`}
                  />
                </button>

                {mobileCategoriesOpen ? (
                  <div className="ml-5 border-l border-brand-navbar-border pl-2">
                    {
                      categoryLinks
                    }
                  </div>
                ) : null}
              </div>
              {authenticated ? (
                <section className="mt-3 border-t border-brand-navbar-border pt-3">
                  <h2 className="mb-1 px-3 font-sans text-xs font-semibold uppercase tracking-wider text-brand-navbar-text/70">
                    Mi cuenta
                  </h2>

                  <div className="space-y-1">
                    {mobileAccountLinks.map(({ href, label, icon: Icon }) => {
                      const active = href === "/cuenta"
                        ? pathname === href
                        : pathname === href || pathname.startsWith(`${href}/`);

                      return (
                        <Link
                          key={href}
                          href={href}
                          onClick={closeMobileMenu}
                          aria-current={active ? "page" : undefined}
                          className={`${mobileNavRow} ${active ? activeMobileNavRow : ""}`}
                        >
                          <Icon className="size-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                          {label}
                        </Link>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => setMobileLogoutConfirmOpen((value) => !value)}
                      aria-expanded={mobileLogoutConfirmOpen}
                      className={mobileNavRow}
                    >
                      <LogOut className="size-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                      Cerrar sesión
                    </button>

                    {mobileLogoutConfirmOpen ? (
                      <div className="rounded-lg border border-brand-navbar-border bg-white p-3">
                        <p className="text-sm font-medium">¿Quieres cerrar tu sesión?</p>
                        <p className="mt-1 text-xs text-slate-500">
                          Tendrás que iniciar sesión nuevamente para acceder a tu cuenta.
                        </p>
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            onClick={() => setMobileLogoutConfirmOpen(false)}
                            className="min-h-10 flex-1 rounded-md border border-slate-300 px-3 text-sm"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={handleMobileLogout}
                            className="min-h-10 flex-1 rounded-md bg-brand-primary px-3 text-sm font-semibold text-brand-text-claro"
                          >
                            Confirmar
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}
            </nav>
          </aside>
        </div>
      ) : null}

      <MiniCart
        isOpen={cartOpen}
        onClose={closeCart}
        items={items}
        totalItems={
          totalItems
        }
        subtotal={subtotal}
        discountTotal={
          discountTotal
        }
        total={total}
        onRemove={
          removeFromCart
        }
      />
    </header>
  );
}
