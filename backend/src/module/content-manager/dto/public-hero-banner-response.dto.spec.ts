import { PublicHeroBannerResponseDto } from './public-hero-banner-response.dto';
import { ContentHeroBanner } from '../entities/content-hero-banner.entity';
import { ContentMediaAsset } from '../entities/content-media-asset.entity';
import { UrlUtil } from '../../../common/utils/url.util';

describe('PublicHeroBannerResponseDto & Media Resolution (*.spec.ts)', () => {
  const originalEnv = process.env.APP_BASE_URL;

  beforeEach(() => {
    process.env.APP_BASE_URL = 'https://api.cocoasalon.com';
  });

  afterEach(() => {
    process.env.APP_BASE_URL = originalEnv;
  });

  it('debe mapear id, link, position, desktopImageUrl y mobileImageUrl sanitizados', () => {
    const desktopAsset = Object.assign(new ContentMediaAsset(), {
      id: 'asset-1',
      publicUrl: 'https://cdn.example.com/desktop.webp',
      storageKey: 'internal/keys/should_not_leak.webp',
      originalName: 'desktop.webp',
      widthPx: 1920,
      heightPx: 1080,
    });

    const mobileAsset = Object.assign(new ContentMediaAsset(), {
      id: 'asset-2',
      publicUrl: 'https://cdn.example.com/mobile.webp',
      storageKey: 'internal/keys/mobile_leak.webp',
      originalName: 'mobile.webp',
      widthPx: 750,
      heightPx: 1000,
    });

    const banner = Object.assign(new ContentHeroBanner(), {
      id: 'banner-uuid-1',
      link: '/ofertas',
      position: 1,
      isActive: true,
      imageAsset: desktopAsset,
      mobileImageAsset: mobileAsset,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      createdById: 'admin-uuid',
    });

    const dto = PublicHeroBannerResponseDto.fromEntity(banner);

    expect(dto.id).toBe('banner-uuid-1');
    expect(dto.link).toBe('/ofertas');
    expect(dto.position).toBe(1);
    expect(dto.desktopImageUrl).toBe('https://cdn.example.com/desktop.webp');
    expect(dto.mobileImageUrl).toBe('https://cdn.example.com/mobile.webp');
    expect(dto.image?.publicUrl).toBe('https://cdn.example.com/desktop.webp');

    // Confirmar que no expone storageKey ni campos internos de auditoría
    const rawDto = JSON.parse(JSON.stringify(dto));
    expect(rawDto.storageKey).toBeUndefined();
    expect(rawDto.createdAt).toBeUndefined();
    expect(rawDto.deletedAt).toBeUndefined();
    expect(rawDto.createdById).toBeUndefined();
  });

  it('debe aplicar fallback determinístico mobileImageUrl = desktopImageUrl cuando no existe media móvil', () => {
    const desktopAsset = Object.assign(new ContentMediaAsset(), {
      id: 'asset-1',
      publicUrl: 'https://cdn.example.com/desktop-only.webp',
      originalName: 'desktop-only.webp',
      widthPx: 1920,
      heightPx: 1080,
    });

    const banner = Object.assign(new ContentHeroBanner(), {
      id: 'banner-uuid-2',
      link: null,
      position: 2,
      isActive: true,
      imageAsset: desktopAsset,
      mobileImageAsset: null,
    });

    const dto = PublicHeroBannerResponseDto.fromEntity(banner);

    expect(dto.desktopImageUrl).toBe('https://cdn.example.com/desktop-only.webp');
    expect(dto.mobileImageUrl).toBe('https://cdn.example.com/desktop-only.webp');
    expect(dto.link).toBeNull();
  });

  it('debe resolver URLs relativas a absolutas HTTPS mediante UrlUtil', () => {
    const relativeAsset = Object.assign(new ContentMediaAsset(), {
      id: 'asset-3',
      publicUrl: '/uploads/content/hero-banners/promo.png',
      originalName: 'promo.png',
    });

    const banner = Object.assign(new ContentHeroBanner(), {
      id: 'banner-uuid-3',
      position: 3,
      imageAsset: relativeAsset,
      mobileImageAsset: null,
    });

    const dto = PublicHeroBannerResponseDto.fromEntity(banner);

    expect(dto.desktopImageUrl).toBe('https://api.cocoasalon.com/uploads/content/hero-banners/promo.png');
    expect(dto.mobileImageUrl).toBe('https://api.cocoasalon.com/uploads/content/hero-banners/promo.png');
  });
});
