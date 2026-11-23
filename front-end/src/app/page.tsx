import CmsHomeHero from "@/components/home/CmsHomeHero";
import type { HomeHeroBanner } from "@/components/home/HomeHero";
import { getPublicHeroBanners } from "@/services/content/public-content.service";
import CmsServicesSection from "@/components/home/CmsServicesSection";
import HomeProductShowcase from "@/components/home/HomeProductShowcase";
import WhyChooseUs from "@/components/home/WhyChooseUs";

export const dynamic = "force-dynamic";

export default async function Home() {
  let banners: HomeHeroBanner[] = [];
  let heroError = false;

  try {
    const content = await getPublicHeroBanners();

    banners = (content ?? []).flatMap((banner) => {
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
  } catch {
    heroError = true;
  }

  return (
    <main className="min-h-[60vh] bg-brand-surface pb-6 sm:pb-10">
      <CmsHomeHero initialBanners={banners} initialError={heroError} />

      <HomeProductShowcase />

      <WhyChooseUs />

      <CmsServicesSection />
    </main>
  );
}
