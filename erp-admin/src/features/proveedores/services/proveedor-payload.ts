import type { SupplierForm } from "@/features/proveedores/schemas/supplierSchema";

export function buildProveedorPayload(
  data: SupplierForm,
  original?: Pick<SupplierForm, "companyName" | "contactName">,
) {
  return {
    ...(original?.companyName.trim() === data.companyName.trim()
      ? {} : { name: data.companyName.trim() }),
    ...(original?.contactName.trim() === data.contactName.trim()
      ? {} : { contactName: data.contactName.trim() }),
    phone: `+503${data.phone.trim()}`,
    email: data.email.trim(),
    address: data.address.trim(),
    nrc: data.nrc.trim() || null,
    taxpayerType: data.taxpayerType || null,
    nit: data.nit.trim() || null,
    economicActivity: data.economicActivity.trim() || null,
  };
}
