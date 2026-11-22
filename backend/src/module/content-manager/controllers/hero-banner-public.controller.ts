import { Controller, Get, Header, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HeroBannerService } from '../services/hero-banner.service';
import { PublicHeroBannerResponseDto } from '../dto/public-hero-banner-response.dto';

@ApiTags('Public - Content Hero Banner')
@Controller(['public/content/home/hero-banners', 'content/home/hero-banners'])
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class HeroBannerPublicController {
  constructor(private readonly heroBannerService: HeroBannerService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=0, must-revalidate')
  @ApiOperation({
    summary:
      'Consultar listado público de hero banners activos ordenados por posición',
    description:
      'Retorna el conjunto de banners públicos activos sin requerir autenticación. Oculta storageKey y auditorías. Soporta fallback de imagen móvil a escritorio.',
  })
  @ApiOkResponse({
    description:
      'Arreglo ordenado sin autenticación de hero banners vigentes y activos.',
    type: [PublicHeroBannerResponseDto],
    schema: {
      example: [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          link: '/catalogo/ofertas',
          position: 1,
          desktopImageUrl: 'https://cdn.cocoasalon.com/content/hero-banners/desktop-1.webp',
          mobileImageUrl: 'https://cdn.cocoasalon.com/content/hero-banners/mobile-1.webp',
          image: {
            publicUrl: 'https://cdn.cocoasalon.com/content/hero-banners/desktop-1.webp',
            widthPx: 1920,
            heightPx: 1080,
            alt: 'Banner Colección Verano',
          },
        },
      ],
    },
  })
  async getPublicBanners(): Promise<PublicHeroBannerResponseDto[]> {
    return this.heroBannerService.findPublicHeroBanners();
  }
}
