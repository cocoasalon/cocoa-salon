"use client";

import Link from "next/link";
import { useEffect, useState, useRef } from "react";
import { getCuboPaymentStatus, retryCuboPayment, type CuboPaymentState } from "@/services/checkout/checkout.service";
import { useCart } from "@/hooks/cart/useCart";
import { clearBuyNowSelection } from "@/lib/buy-now";
import { ApiRequestError } from "@/lib/api-client";

type PendingOrder = { orderId: string; guestAccessToken: string | null; buyNow: boolean };
const STORAGE_KEY = "cocoa_cubo_order";
const LAST_ORDER_KEY = "cocoa_cubo_last_order";

export default function PaymentResultPage() {
  const [order, setOrder] = useState<PendingOrder | null>(null);
  const [status, setStatus] = useState<CuboPaymentState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [expired, setExpired] = useState(false);
  const [cycle, setCycle] = useState(0);
  const { refreshCart } = useCart();
  const refreshRef = useRef(refreshCart);
  const autoRedirect = useRef(false);
  const initialized = useRef(false);

  useEffect(() => { refreshRef.current = refreshCart; }, [refreshCart]);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    autoRedirect.current = new URLSearchParams(window.location.search).get("start") === "1";
    window.history.replaceState(window.history.state, "", window.location.pathname);
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY) ?? sessionStorage.getItem(LAST_ORDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PendingOrder;
        if (typeof parsed.orderId === "string") setOrder(parsed);
      }
    } catch {
      setError("No fue posible recuperar la información del pedido.");
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!order) return;
    let timer: number | undefined;
    let attempts = 0;
    const controller = new AbortController();
    const poll = async () => {
      setChecking(true);
      try {
        const result = await getCuboPaymentStatus(order.orderId, order.guestAccessToken, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(result);
        setExpired(false);
        setError("");
        attempts += 1;
        if (result.uiStatus === "APPROVED") {
          if (order.buyNow) clearBuyNowSelection();
          sessionStorage.setItem(LAST_ORDER_KEY, JSON.stringify(order));
          sessionStorage.removeItem(STORAGE_KEY);
          void refreshRef.current().catch(() => undefined);
          return;
        }
        if (result.paymentStatus === "CANCELLED" || result.paymentStatus === "FAILED") {
          return;
        }
        if (autoRedirect.current && result.uiStatus === "PENDING" && result.linkStatus === "AVAILABLE" && result.paymentUrl) {
          autoRedirect.current = false;
          window.location.assign(result.paymentUrl);
          return;
        }
        if (["PENDING", "IN_REVIEW"].includes(result.uiStatus) && attempts < result.maxPollAttempts) {
          timer = window.setTimeout(poll, Math.max(1000, result.pollIntervalMs));
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setExpired(cause instanceof ApiRequestError && cause.status === 410);
          setError(cause instanceof Error ? cause.message : "No se pudo consultar el pago.");
        }
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    };
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [order, cycle]);

  const retry = async () => {
    if (!order || retrying) return;
    setRetrying(true);
    setError("");
    try {
      await retryCuboPayment(order.orderId, order.guestAccessToken);
      setExpired(false);
      autoRedirect.current = true;
      setCycle(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo reintentar el pago.");
    } finally { setRetrying(false); }
  };

  const approved = status?.uiStatus === "APPROVED";
  const terminalFailure = status?.paymentStatus === "CANCELLED" || status?.paymentStatus === "FAILED";
  const startNewPurchase = () => {
    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(LAST_ORDER_KEY);
    window.location.assign("/checkout");
  };
  return (
    <main className="mx-auto max-w-xl px-5 py-16 text-center">
      <h1 className="text-3xl font-semibold">{approved ? "¡Pago confirmado!" : "Estado de tu pago"}</h1>
      {status && <p className="mt-3 font-medium">Pedido #{status.orderNumber}</p>}
      <p className="mt-4 text-brand-text-muted" role="status">
        {!loaded || checking && !status ? "Consultando el pago..." : approved ? "Tu compra fue realizada correctamente."
          : terminalFailure || status?.uiStatus === "REJECTED" ? "El pago no fue aprobado o fue cancelado."
          : status?.uiStatus === "IN_REVIEW" ? "El pago está en revisión."
          : order ? "Estamos esperando la confirmación de Cubo." : "No hay un pago pendiente en este navegador."}
      </p>
      {error && <p className="mt-4 text-red-600" role="alert">{error}</p>}
      <div className="mt-6 flex flex-col gap-3">
        {!expired && !approved && status?.uiStatus === "PENDING" && status.linkStatus === "AVAILABLE" && status.paymentUrl && (
          <a href={status.paymentUrl} className="rounded-md bg-brand-primary px-5 py-3 font-semibold text-brand-text-claro">Ir a Cubo</a>
        )}
        {!terminalFailure && (expired || status?.uiStatus === "REJECTED" || status?.linkStatus === "UNAVAILABLE" && status?.uiStatus === "PENDING") && (
          <button disabled={retrying} onClick={retry} className="rounded-md bg-brand-primary px-5 py-3 font-semibold text-brand-text-claro disabled:opacity-50">Reintentar pago</button>
        )}
        {terminalFailure && <button onClick={startNewPurchase} className="rounded-md border px-5 py-3">Volver al checkout</button>}
        {order && !approved && <button disabled={checking || retrying} onClick={() => setCycle(value => value + 1)} className="rounded-md border px-5 py-3 disabled:opacity-50">Consultar estado</button>}
        {approved && !order?.guestAccessToken && <Link href="/cuenta/pedidos" className="rounded-md border px-5 py-3">Ver mis pedidos</Link>}
        <Link href="/productos" className="rounded-md border px-5 py-3">Volver a la tienda</Link>
      </div>
    </main>
  );
}
