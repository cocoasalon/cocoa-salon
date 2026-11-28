import { z } from "zod";

export const loginSchema = z.object({
  usuario: z
    .string()
    .trim()
    .min(1, "El usuario o correo electrónico es obligatorio.")
    .refine(
      (val) => (val.includes("@") ? z.string().email().safeParse(val).success : val.length >= 3),
      { message: "Ingresa un usuario válido o un correo electrónico válido." },
    ),

  password: z
    .string()
    .min(1, "La contraseña es obligatoria.")
    .min(
      6,
      "La contraseña debe tener al menos 6 caracteres.",
    ),
});

export type LoginFormValues = z.infer<typeof loginSchema>;
