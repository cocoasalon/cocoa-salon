import { redirect } from "next/navigation";

export default async function LegacyOrderDetailPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const { orderNumber } = await params;
  redirect(`/ventas/${encodeURIComponent(orderNumber)}`);
}
