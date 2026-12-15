import type { SupplierForm } from "@/features/proveedores/schemas/supplierSchema";

export function buildProveedorPayload(data: SupplierForm) {
  return {
    name: data.companyName.trim(),
    contactName: data.contactName.trim(),
    phone: `+503${data.phone.trim()}`,
    email: data.email.trim(),
    address: data.address.trim(),
  };
}
