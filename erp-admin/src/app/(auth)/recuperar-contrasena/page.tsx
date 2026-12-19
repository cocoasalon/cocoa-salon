"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export default function RecoverPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!response.ok) throw new Error(response.status === 429 ? "Demasiadas solicitudes. Intenta más tarde." : "No fue posible solicitar la recuperación.");
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible solicitar la recuperación.");
    } finally { setBusy(false); }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-6">
      <h1 className="text-3xl font-semibold">Recuperar contraseña</h1>
      {sent ? <p role="status">Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.</p> :
        <form onSubmit={submit} className="space-y-4">
          <label className="block text-sm font-medium" htmlFor="email">Correo electrónico</label>
          <input id="email" type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className="w-full rounded-md border border-slate-300 px-4 py-3" />
          <button disabled={busy} className="w-full rounded-md bg-brand-primary px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Enviando..." : "Enviar enlace"}</button>
        </form>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <Link href="/login" className="text-center underline">Volver a iniciar sesión</Link>
    </main>
  );
}
