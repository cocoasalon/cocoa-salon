"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { changePasswordSchema } from "@/features/auth/schemas/change-password.schema";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setLoaded(true);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !token) return;
    const parsed = changePasswordSchema.safeParse({ temporaryPassword: token, newPassword: password, confirmPassword: confirmation });
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: password }),
      });
      if (!response.ok) throw new Error(response.status === 401 ? "El enlace es inválido o ha expirado. Solicita uno nuevo." : "No fue posible restablecer la contraseña.");
      setDone(true);
      setPassword("");
      setConfirmation("");
      setToken("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible restablecer la contraseña.");
    } finally { setBusy(false); }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-6">
      <h1 className="text-3xl font-semibold">Nueva contraseña</h1>
      {done ? <p role="status">Contraseña actualizada correctamente.</p> : !loaded ? <p>Cargando...</p> : token.length < 32 ? (
        <Link href="/recuperar-contrasena" className="underline">Solicitar un nuevo enlace de recuperación</Link>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <label className="block text-sm font-medium" htmlFor="password">Nueva contraseña</label>
          <input id="password" type="password" autoComplete="new-password" required value={password} onChange={event => setPassword(event.target.value)} className="w-full rounded-md border border-slate-300 px-4 py-3" />
          <label className="block text-sm font-medium" htmlFor="confirmation">Confirmar contraseña</label>
          <input id="confirmation" type="password" autoComplete="new-password" required value={confirmation} onChange={event => setConfirmation(event.target.value)} className="w-full rounded-md border border-slate-300 px-4 py-3" />
          <button disabled={busy} className="w-full rounded-md bg-brand-primary px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Guardando..." : "Restablecer contraseña"}</button>
        </form>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <Link href="/login" className="text-center underline">Volver a iniciar sesión</Link>
    </main>
  );
}
