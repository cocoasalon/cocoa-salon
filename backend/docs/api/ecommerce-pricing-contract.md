# Contrato de Precios, Descuentos y Vigencia Ecommerce

## 1. Definición Semántica Centralizada
Todas las capas del backend (Admin, Ecommerce Público, Portada, Carrito y Checkout) operan bajo la misma función pura de especificación (`ProductSpecification.calculateEffectivePrice` e `isDiscountActive`):

- **Precio Base (`salePrice`)**: Valor nominal del producto (numérico mayor o igual a 0).
- **Descuento (`discount`)**: Porcentaje entero o decimal en el rango `[0, 100]`.
- **Ventana de Vigencia (`[discountStartsAt, discountEndsAt]`)**: Extremos inclusivos evaluados en UTC/ISO-8601:
  $$\text{activo} \iff \text{discount} > 0 \land (\text{discountStartsAt} \le \text{fechaReferencia} \le \text{discountEndsAt})$$
- **Fórmula de Precio Efectivo y Redondeo**:
  $$\text{effectivePrice} = \text{ROUND}(\text{salePrice} \times (1 - \text{discount} / 100), 2)$$
  Calculado con redondeo simétrico determinista (`Math.round((x + Number.EPSILON) * 100) / 100` en JavaScript y `ROUND(sale_price * (1 - discount / 100.0), 2)` en PostgreSQL).

---

## 2. Comportamiento en Actualizaciones Parciales (`PATCH /api/v1/products/:id`)
- **Campo Omitido (`undefined`)**: Se preserva el valor existente en base de datos. Si se modifica `salePrice` omitiendo `discount`, la promoción se mantiene activa recalculando el `effectivePrice` con el nuevo precio base.
- **Retiro de Promoción (`discount: 0` o `discount: null`)**: Se limpian las fechas y se desactiva la oferta (`effectivePrice = salePrice`).
- **Promociones Futuras o Vencidas**: Se persisten los datos configurados, pero `effectivePrice` retorna el precio base sin rebaja y `isActive = false` en `PublicDiscountInfoDto`.

---

## 3. Ejemplos JSON de Respuesta

### Antes (Divergencias en redondeo y vigencia inconsistente)
```json
{
  "id": "prod-123",
  "salePrice": "19.99",
  "effectivePrice": 16.9915,
  "discount": {
    "percentage": 15,
    "isActive": true
  }
}
```

### Después (Unificado a 2 decimales y vigencia exacta)
#### Oferta Activa Vigente:
```json
{
  "id": "prod-123",
  "commercialName": "Blusa Seda",
  "salePrice": 19.99,
  "effectivePrice": 16.99,
  "discount": 15,
  "discountStartsAt": "2026-06-01T00:00:00.000Z",
  "discountEndsAt": "2026-06-30T23:59:59.000Z"
}
```

#### Oferta Expirada o Futura:
```json
{
  "id": "prod-123",
  "commercialName": "Blusa Seda",
  "salePrice": 19.99,
  "effectivePrice": 19.99,
  "discount": 15,
  "discountStartsAt": "2026-12-01T00:00:00.000Z",
  "discountEndsAt": "2026-12-31T23:59:59.000Z"
}
```
