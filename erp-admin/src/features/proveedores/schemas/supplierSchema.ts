import { z } from "zod";

const NAME_PATTERN = /^[\p{L}\p{M} ]+$/u;
export const TAXPAYER_TYPES = [
  "GRAN_CONTRIBUYENTE", "MEDIANO_CONTRIBUYENTE", "PEQUENO_CONTRIBUYENTE", "OTRO",
] as const;

function nameSchema(label: string, legacyValue?: string) {
  return z.string().trim()
    .min(1, `${label} es obligatorio`)
    .max(150, `${label} no puede superar los 150 caracteres`)
    .refine(
      (value) => NAME_PATTERN.test(value) ||
        (Boolean(legacyValue?.trim()) && value === legacyValue?.trim()),
      "Usa solo letras y espacios; se permiten tildes y ñ",
    );
}

export function createSupplierSchema(legacyNames?: {
  companyName?: string;
  contactName?: string;
}) {
  return z.object({
    companyName: nameSchema("El nombre de la empresa", legacyNames?.companyName)
      .min(2, "El nombre de la empresa debe tener al menos 2 caracteres"),
    contactName: nameSchema("El nombre de contacto", legacyNames?.contactName)
      .min(2, "El nombre de contacto debe tener al menos 2 caracteres"),
    phone: z.string().trim().regex(
      /^\d{8}$/,
      "El teléfono debe contener exactamente 8 números",
    ),
    email: z.string().trim()
      .min(1, "El correo electrónico es obligatorio")
      .email("Ingresa un correo electrónico válido")
      .max(150, "El correo no puede superar los 150 caracteres"),
    address: z.string().trim()
      .min(1, "La dirección es obligatoria")
      .max(100, "La dirección no puede superar los 100 caracteres"),
    nrc: z.string().trim().refine(
      (value) => !value || /^\d{1,12}(-\d)?$/.test(value),
      "El NRC debe contener dígitos y un guion opcional (ej. 123456-7)",
    ),
    taxpayerType: z.union([z.literal(""), z.enum(TAXPAYER_TYPES)]),
    nit: z.string().trim().refine(
      (value) => !value || /^(\d{4}-\d{6}-\d{3}-\d|\d{14})$/.test(value),
      "El NIT debe contener 14 dígitos (ej. 0614-123456-101-2)",
    ),
    economicActivity: z.string().trim().max(150, "La actividad económica no puede superar los 150 caracteres"),
  });
}

export const supplierSchema = createSupplierSchema();

export type SupplierForm = z.infer<typeof supplierSchema>;
