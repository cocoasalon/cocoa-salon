"use client";

import { useState, type ReactNode } from "react";

import HomeHero, { type HomeHeroBanner } from "@/components/home/HomeHero";
import { getPublicHeroBanners } from "@/services/content/public-content.service";

function HeroStateShell({
  children,
  role,
  ariaLive,
  ariaBusy,
}: {
  children: ReactNode;
  role?: "status" | "alert";
  ariaLive?: "polite";
  ariaBusy?: boolean;
}) {
  return (
    <section className="w-full">
      <div className="relative overflow-hidden bg-brand-info-footer">
        <div
          role={role}
          aria-live={ariaLive}
          aria-busy={ariaBusy}
          className="relative flex min-h-[360px] items-center justify-center px-6 py-10 text-center md:aspect-[12/5] md:min-h-0"
        >
          {children}
        </div>
      </div>
    </section>
  );
}

export default function CmsHomeHero({
  initialBanners,
  initialError,
}: {
  initialBanners: HomeHeroBanner[];
  initialError: boolean;
}) {
  const [banners, setBanners] = useState(initialBanners);
  const [status, setStatus] = useState<"ready" | "empty" | "error">(
    initialError ? "error" : initialBanners.length > 0 ? "ready" : "empty",
  );

  const retry = async () => {
    setStatus("error");

    try {
      const content = await getPublicHeroBanners(undefined);
      const validBanners = (content ?? []).flatMap((banner) => {
        const imageSrc = banner.desktopImageUrl || banner.image?.publicUrl;

        if (!imageSrc) return [];

        return [{
          id: banner.id,
          imageSrc,
          mobileImageSrc: banner.mobileImageUrl || undefined,
          imageAlt: banner.image?.alt || "Banner promocional de Cocoa Salon",
          href: banner.link ?? undefined,
        }];
      });

      setBanners(validBanners);
      setStatus(validBanners.length > 0 ? "ready" : "empty");
    } catch {
      setStatus("error");
    }
  };

  if (status === "empty") {
    return (
      <HeroStateShell>
        <p className="text-sm font-medium text-brand-text-muted">
          No hay contenido destacado disponible en este momento.
        </p>
      </HeroStateShell>
    );
  }

  if (status === "error") {
    return (
      <HeroStateShell role="alert">
        <div>
          <p className="text-sm font-medium text-brand-text-muted">
            No pudimos cargar el contenido principal en este momento.
          </p>
          <button
            type="button"
            onClick={() => void retry()}
            className="mt-4 inline-flex h-9 items-center justify-center rounded-md border border-brand-primary px-4 text-sm font-semibold text-brand-primary transition hover:bg-brand-action-secondary-hover"
          >
            Reintentar
          </button>
        </div>
      </HeroStateShell>
    );
  }

  return <HomeHero banners={banners} />;
}
