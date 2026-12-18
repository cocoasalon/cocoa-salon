/** Render API timestamps in the business timezone in both list and detail views. */
export function formatSaleDate(value: string | null | undefined): string {
  if (!value) return "No disponible";
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return "No disponible";
  return new Intl.DateTimeFormat("es-SV", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/El_Salvador",
  }).format(timestamp);
}
