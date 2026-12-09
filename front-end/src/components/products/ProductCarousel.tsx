"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import ProductCard from "@/components/products/ProductCard";
import type { Product } from "@/types/products/product.types";

type ProductCarouselProps = {
  products: Product[];
  sectionLabel: string;
  badgeLabel?: string;
  isLoading?: boolean;
  hasError?: boolean;
  emptyMessage?: string;
  errorMessage?: string;
  onRetry?: () => void;
};

const skeletonItems = ["first", "second", "third", "fourth"];

export default function ProductCarousel({
  products,
  sectionLabel,
  badgeLabel,
  isLoading = false,
  hasError = false,
  emptyMessage = "No hay productos para mostrar.",
  errorMessage = "No pudimos cargar estos productos.",
  onRetry,
}: ProductCarouselProps) {
  const scrollContainerRef =
    useRef<HTMLDivElement>(null);
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollForward, setCanScrollForward] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const isCarousel = products.length > 4;

  useEffect(() => {
    const element = scrollContainerRef.current;
    if (!element || !isCarousel) return;

    const updateControls = () => {
      setCanScrollBack(element.scrollLeft > 1);
      setCanScrollForward(element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
    };

    element.scrollLeft = 0;
    updateControls();
    const observer = new ResizeObserver(updateControls);
    observer.observe(element);
    element.addEventListener("scroll", updateControls, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", updateControls);
    };
  }, [products, isCarousel, isLoading, hasError]);

  useEffect(() => {
    const element = scrollContainerRef.current;
    if (!element || !isCarousel || isLoading || hasError || isHovered || hasFocus) return;

    const interval = window.setInterval(() => {
      if (document.hidden || element.scrollWidth <= element.clientWidth + 1) return;
      const atEnd = element.scrollLeft + element.clientWidth >= element.scrollWidth - 1;
      const cardWidth = element.firstElementChild?.getBoundingClientRect().width ?? 260;
      element.scrollTo({
        left: atEnd ? 0 : element.scrollLeft + cardWidth + 24,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    }, 5_000);

    return () => window.clearInterval(interval);
  }, [products, isCarousel, isLoading, hasError, isHovered, hasFocus]);

  const scrollByCard = (direction: -1 | 1) => {
    const element =
      scrollContainerRef.current;

    if (!element) {
      return;
    }

    element.scrollBy({
      left: direction * ((element.firstElementChild?.getBoundingClientRect().width ?? 260) + 24),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={`Cargando ${sectionLabel}`}
        className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4"
      >
        <span className="sr-only">
          Cargando productos...
        </span>

        {skeletonItems.map((item) => (
          <div
            key={item}
            aria-hidden="true"
            className="h-[286px] animate-pulse rounded-lg border border-brand-border bg-brand-surface p-3 shadow-sm"
          >
            <div className="h-48 rounded-lg bg-brand-surface-muted" />
            <div className="mx-auto mt-3 h-3 w-2/3 rounded bg-brand-surface-muted" />
            <div className="mx-auto mt-2 h-3 w-1/3 rounded bg-brand-surface-muted" />
          </div>
        ))}
      </div>
    );
  }

  if (hasError) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-brand-border bg-brand-surface px-5 py-6 text-center shadow-sm"
      >
        <p className="text-sm font-medium text-brand-text-muted">
          {errorMessage}
        </p>

        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex h-9 items-center justify-center rounded-md border border-brand-primary px-4 text-sm font-semibold text-brand-primary transition hover:bg-brand-action-secondary-hover"
          >
            Reintentar
          </button>
        ) : null}
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="rounded-lg border border-brand-border bg-brand-surface px-5 py-6 text-center shadow-sm">
        <p className="text-sm font-medium text-brand-text-muted">
          {emptyMessage}
        </p>
      </div>
    );
  }

  return (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setHasFocus(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHasFocus(false);
      }}
    >
      <div className="relative">
      {isCarousel && <button
        type="button"
        aria-label={`Ver productos anteriores de ${sectionLabel}`}
        onClick={() => scrollByCard(-1)}
        disabled={!canScrollBack}
        className="absolute left-0 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-brand-primary bg-brand-surface text-brand-primary shadow-sm transition hover:bg-brand-primary hover:text-brand-on-primary disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>}

      <div
        ref={scrollContainerRef}
        role={isCarousel ? "region" : undefined}
        aria-roledescription={isCarousel ? "carrusel" : undefined}
        aria-label={sectionLabel}
        tabIndex={isCarousel ? 0 : undefined}
        onKeyDown={(event) => {
          if (!isCarousel || event.target !== event.currentTarget) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            scrollByCard(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
        className={isCarousel
          ? "flex snap-x snap-mandatory gap-6 overflow-x-auto pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          : products.length <= 2 ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),280px))] justify-center gap-6" : "grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4"}
      >
        {products.map((product) => (
          <div
            key={product.id}
            className={isCarousel
              ? "min-w-0 flex-[0_0_80%] snap-center max-sm:first:ml-[10%] max-sm:last:mr-[10%] sm:flex-[0_0_calc((100%_-_24px)/2)] sm:snap-start lg:flex-[0_0_calc((100%_-_72px)/4)]"
              : "min-w-0"}
          >
            <ProductCard
              product={product}
              variant="home"
              badgeLabel={badgeLabel}
            />
          </div>
        ))}
      </div>

      {isCarousel && <button
        type="button"
        aria-label={`Ver más productos de ${sectionLabel}`}
        onClick={() => scrollByCard(1)}
        disabled={!canScrollForward}
        className="absolute right-0 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-brand-primary bg-brand-surface text-brand-primary shadow-sm transition hover:bg-brand-primary hover:text-brand-on-primary disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>}
      </div>
    </div>
  );
}
