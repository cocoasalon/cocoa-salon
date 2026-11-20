"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { getPublicLogo } from "@/services/content/public-content.service";
import type { PublicLogoPlacement } from "@/types/content/public-content.types";

type LogoProps = {
  href?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  priority?: boolean;
  placement?: PublicLogoPlacement;
};

const textSizeClasses = {
  sm: "text-2xl",
  md: "text-3xl",
  lg: "text-4xl",
};

const imageSizeClasses = {
  sm: "max-h-7 max-w-[110px]",
  md: "max-h-9 max-w-[140px]",
  lg: "max-h-12 max-w-[180px]",
};

const imageDimensions = {
  sm: {
    width: 110,
    height: 28,
  },
  md: {
    width: 140,
    height: 36,
  },
  lg: {
    width: 180,
    height: 48,
  },
};

export default function Logo({
  href = "/",
  size = "md",
  className = "",
  priority = false,
  placement = "store_header",
}: LogoProps) {
  const [publishedLogo, setPublishedLogo] = useState<{
    placement: PublicLogoPlacement;
    url: string | null;
  } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadLogo() {
      try {
        const content = await getPublicLogo(placement, controller.signal);

        if (controller.signal.aborted) {
          return;
        }

        setPublishedLogo({ placement, url: content?.publicUrl ?? null });
        setImageFailed(false);
      } catch (error) {
        if (
          controller.signal.aborted ||
          (error instanceof DOMException &&
            error.name === "AbortError")
        ) {
          return;
        }

        setPublishedLogo({ placement, url: null });
      }
    }

    void loadLogo();

    return () => controller.abort();
  }, [placement]);

  const logoUrl = publishedLogo?.placement === placement ? publishedLogo.url : null;

  const showPublishedLogo = Boolean(
    logoUrl && !imageFailed,
  );

  const dimensions = imageDimensions[size];

  const logoClassName = [
    "inline-flex items-center leading-none text-current",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const fallbackClassName = [
    "font-serif leading-none",
    textSizeClasses[size],
  ].join(" ");

  return (
    <Link
      href={href}
      aria-label="Ir al inicio de Cocoa Salon"
      className={logoClassName}
    >
      {showPublishedLogo ? (
        // El CMS puede servir imágenes desde distintos hosts.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl ?? ""}
          alt="Cocoa Salon"
          width={dimensions.width}
          height={dimensions.height}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          className={`h-auto w-auto object-contain ${imageSizeClasses[size]}`}
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span className={fallbackClassName}>
          Cocoa Salon
        </span>
      )}
    </Link>
  );
}
