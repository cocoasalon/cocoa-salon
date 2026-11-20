"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { ERP_LOGO_UPDATED_EVENT, type ErpLogoUpdatedDetail } from "@/lib/erp-logo-events";

const LOCAL_LOGO = "/logo blanco.png";

export default function Logo() {
  const [logoUrl, setLogoUrl] = useState(LOCAL_LOGO);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let updatedBySave = false;

    const handleLogoUpdated = (event: Event) => {
      const { publicUrl } = (event as CustomEvent<ErpLogoUpdatedDetail>).detail;
      updatedBySave = true;
      controller.abort();
      setLogoUrl(publicUrl?.trim() || LOCAL_LOGO);
    };
    window.addEventListener(ERP_LOGO_UPDATED_EVENT, handleLogoUpdated);

    const loadLogo = async () => {
      try {
        const response = await fetch("/api/public/content/home/logo/erp", {
          cache: "no-store",
          credentials: "omit",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("No se pudo consultar el logo del ERP.");
        const { data } = await response.json() as {
          data?: { publicUrl?: string | null; fallbackFrom?: string | null };
        };
        if (active && !updatedBySave) {
          setLogoUrl(data?.fallbackFrom === "local" ? LOCAL_LOGO : data?.publicUrl?.trim() || LOCAL_LOGO);
        }
      } catch {
        if (active && !updatedBySave) setLogoUrl(LOCAL_LOGO);
      }
    };
    void loadLogo();

    return () => {
      active = false;
      controller.abort();
      window.removeEventListener(ERP_LOGO_UPDATED_EVENT, handleLogoUpdated);
    };
  }, []);

  return (
    <Image
      src={logoUrl}
      alt="Logo Cocoa Salon"
      width={160}
      height={50}
      className="h-[50px] w-40 object-contain object-left"
      onError={() => setLogoUrl(LOCAL_LOGO)}
      unoptimized
      priority
    />
  );
}
