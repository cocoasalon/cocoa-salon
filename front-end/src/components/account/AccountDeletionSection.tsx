"use client";

import { useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { clearAuthSession } from "@/lib/auth-session";
import { deleteCustomerAccount, getPendingOrdersForDeletion, type PendingOrdersForDeletion } from "@/services/profile/profile.service";

export default function AccountDeletionSection() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const requestRef = useRef(false);
  const pendingRequestRef = useRef(0);
  const [step, setStep] = useState<"information" | "confirmation">("information");
  const [pending, setPending] = useState<PendingOrdersForDeletion | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function openDialog() {
    if (requestRef.current) return;
    const requestId = ++pendingRequestRef.current;
    setStep("information"); setPending(null); setAcknowledged(false); setPassword(""); setError(null);
    dialogRef.current?.showModal(); setLoading(true);
    try {
      const summary = await getPendingOrdersForDeletion();
      if (requestId === pendingRequestRef.current) setPending(summary);
    } catch (caught) {
      if (requestId === pendingRequestRef.current) setError(caught instanceof Error ? caught.message : "No se pudieron consultar los pedidos pendientes.");
    } finally {
      if (requestId === pendingRequestRef.current) setLoading(false);
    }
  }

  async function confirmDeletion() {
    if (requestRef.current || !pending || !acknowledged || !password || saving) return;
    requestRef.current = true; setSaving(true); setError(null);
    try {
      await deleteCustomerAccount(password, pending.hasPendingOrders);
      dialogRef.current?.close();
      clearAuthSession();
      // A full navigation takes precedence over the portal's signed-out redirect.
      window.location.replace("/");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo eliminar la cuenta.");
    } finally { requestRef.current = false; setSaving(false); }
  }

  return (
    <section aria-labelledby="account-administration-title" className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
      <h2 id="account-administration-title" className="text-lg font-bold text-stone-900">Administración de cuenta</h2>
      <p className="mt-2 text-sm text-stone-500">Puedes solicitar la eliminación de tu cuenta si ya no deseas utilizar nuestros servicios.</p>
      <button type="button" disabled={saving} onClick={() => void openDialog()} className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-red-600 px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50">Eliminar mi cuenta</button>
      <dialog ref={dialogRef} aria-labelledby="account-deletion-title" aria-describedby="account-deletion-description" onCancel={(event) => { if (requestRef.current) event.preventDefault(); }} onClose={() => { ++pendingRequestRef.current; setStep("information"); setAcknowledged(false); setPassword(""); }} className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-2xl border border-stone-200 bg-white p-6 text-stone-900 shadow-2xl backdrop:bg-stone-900/60 backdrop:backdrop-blur-xs">
        <TriangleAlert className="mb-4 size-7 text-red-600" aria-hidden="true" />
        <h2 id="account-deletion-title" className="text-lg font-bold sm:text-xl">{step === "information" ? "¿Deseas eliminar tu cuenta?" : "Confirmación de eliminación"}</h2>
        <div id="account-deletion-description" className="mt-3 space-y-3 text-sm leading-6 text-stone-600">
          <p>Perderás acceso a tu cuenta y perfil. Tus compras anteriores permanecerán registradas.</p>
          {loading ? <p role="status">Consultando pedidos pendientes...</p> : pending?.hasPendingOrders ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">Tienes {pending.pendingOrdersCount} pedido{pending.pendingOrdersCount === 1 ? "" : "s"} pendiente{pending.pendingOrdersCount === 1 ? "" : "s"}. Continuarán procesándose y recibirás novedades por correo.</p> : pending ? <p>No tienes pedidos pendientes.</p> : null}
        </div>
        {step === "confirmation" && <div className="mt-4 space-y-4">
          <label className="block text-sm font-medium text-stone-700" htmlFor="delete-account-password">Contraseña actual</label>
          <input id="delete-account-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="min-h-11 w-full rounded-lg border border-stone-300 px-3 outline-brand-primary" />
          <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-stone-700"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} className="mt-1 size-4 shrink-0 accent-brand-primary" />{pending?.hasPendingOrders ? "Entiendo que perderé acceso a mi cuenta, pero mis pedidos pendientes continuarán procesándose y recibiré noticias por correo." : "Entiendo que perderé acceso a mi cuenta y que mis compras se conservarán."}</label>
        </div>}
        {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()} className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 transition hover:bg-stone-50 disabled:opacity-50">Cancelar</button>
          {step === "information" ? <button type="button" disabled={loading || !pending} onClick={() => setStep("confirmation")} className="min-h-11 rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-brand-text-claro transition hover:bg-brand-primary-hover disabled:opacity-50">Continuar</button> : <button type="button" disabled={saving || !acknowledged || !password || !pending} onClick={() => void confirmDeletion()} className="min-h-11 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">{saving ? "Eliminando..." : "Eliminar definitivamente"}</button>}
        </div>
      </dialog>
    </section>
  );
}
