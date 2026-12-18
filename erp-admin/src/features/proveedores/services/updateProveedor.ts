import type { SupplierForm } from "@/features/proveedores/schemas/supplierSchema";
import type { ProveedorMutationResponse } from "@/features/proveedores/types/proveedor.types";

import { requestProveedores } from "@/features/proveedores/services/proveedor-api";
import { buildProveedorPayload } from "./proveedor-payload";

export async function updateProveedor(
  id: string,
  data: SupplierForm,
  original?: Pick<SupplierForm, "companyName" | "contactName">,
): Promise<ProveedorMutationResponse> {
  const { response, body } = await requestProveedores(
    `/api/proveedores/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildProveedorPayload(data, original)),
    },
  );

  return {
    status: response.status,
    data: body,
  };
}
