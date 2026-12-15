import { ProveedorServiceError } from "../errors/proveedor-service.error";
import type { ApiErrorPayload } from "@/features/proveedores/types/proveedor.types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeErrorPayload(value: unknown): ApiErrorPayload | null {
  if (!isRecord(value)) {
    return null;
  }

  const source = isRecord(value.error) ? value.error : value;
  const message =
    typeof source.message === "string" ||
    (Array.isArray(source.message) &&
      source.message.every((item) => typeof item === "string"))
      ? source.message
      : undefined;
  const details = Array.isArray(source.details)
    ? source.details.flatMap((detail) =>
        isRecord(detail) &&
        typeof detail.field === "string" &&
        Array.isArray(detail.errors) &&
        detail.errors.every((error) => typeof error === "string")
          ? [{ field: detail.field, errors: detail.errors as string[] }]
          : [],
      )
    : undefined;

  return {
    ...(message !== undefined ? { message } : {}),
    ...(typeof source.code === "string" ? { code: source.code } : {}),
    ...(details !== undefined ? { details } : {}),
    ...(typeof value.error === "string"
      ? { error: value.error }
      : {}),
    ...(typeof value.statusCode === "number"
      ? { statusCode: value.statusCode }
      : {}),
  };
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    return null;
  }
}

function getErrorMessage(
  payload: ApiErrorPayload | null,
): string {
  if (typeof payload?.message === "string") {
    return payload.message;
  }

  if (Array.isArray(payload?.message)) {
    return payload.message.join(" ");
  }

  return "No se pudo completar la operación de proveedores.";
}

export async function requestProveedores(
  input: string,
  init?: RequestInit,
): Promise<{ response: Response; body: unknown }> {
  const response = await fetch(input, {
    ...init,
    cache: "no-store",
  });
  const body = await readJson(response);

  if (!response.ok) {
    const payload = normalizeErrorPayload(body);

    throw new ProveedorServiceError(
      getErrorMessage(payload),
      response.status,
      payload,
    );
  }

  return { response, body };
}
