import { z } from "zod";

const NAME_PATTERN = /^[\p{L}\p{M} ]+$/u;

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
    contactName: nameSchema("El nombre de contacto", legacyNames?.contactName),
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
  });
}

export const supplierSchema = createSupplierSchema();

export type SupplierForm = z.infer<typeof supplierSchema>;
