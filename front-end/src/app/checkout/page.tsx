"use client";

import { useCart } from "@/hooks/cart/useCart";
import { useMemo, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import {
  getCheckoutPreview,
  createCheckout,
  CheckoutError,
  getCheckoutErrorMessage,
} from "@/services/checkout/checkout.service";

import type {
  CheckoutRequest,
  CheckoutPreviewRequest,
  CheckoutPreviewResponse,
} from "@/types/checkout/checkout.types";

import type { PaymentData, PaymentMethod } from "@/components/checkout/CheckoutPayment";

import AccordionStep from "@/components/checkout/AccordionStep";
import type { CheckoutStep } from "@/components/checkout/CheckoutSteps";
import CheckoutContact from "@/components/checkout/CheckoutContact";
import { validateContact } from "@/components/checkout/CheckoutContact";
import type { ContactData } from "@/components/checkout/CheckoutContact";
import CheckoutErrorDialog from "@/components/checkout/CheckoutErrorDialog";
import CheckoutShipping from "@/components/checkout/CheckoutShipping";
import type { ShippingData } from "@/components/checkout/CheckoutShipping";
import CheckoutPayment from "@/components/checkout/CheckoutPayment";
import CheckoutSummary from "@/components/checkout/CheckoutSummary";
import type { CheckoutSummaryItem } from "@/components/checkout/CheckoutSummary";
import { readAccessToken, readAuthSessionIdentity, subscribeToAuthSession } from "@/lib/auth-session";
import LegalAcceptanceFields from "@/features/legal-acceptance/LegalAcceptanceFields";
import { LEGAL_ACCEPTANCE_REQUIRED_EVENT, LEGAL_DOCUMENT_TYPES } from "@/features/legal-acceptance/legal-acceptance";
import { useLegalAcceptances } from "@/features/legal-acceptance/useLegalAcceptances";
import {
  clearBuyNowSelection,
  readBuyNowSelection,
} from "@/lib/buy-now";
import type { BuyNowSelection } from "@/lib/buy-now";
import { isValidDui } from "@/lib/validations/dui";

const STEP_ORDER: CheckoutStep[] = [
  "contact",
  "shipping",
  "payment",
];

const STEP_TITLES: Record<CheckoutStep, string> = {
  contact: "Contacto",
  shipping: "Opciones de env\u00edo",
  payment: "M\u00e9todo de pago",
};

export default function CheckoutPage() {
  const router = useRouter();
  const {
    clearCart,
    items,
    totalItems,
    subtotal,
    discountTotal,
    total,
    isSyncing,
  } = useCart();

  const [currentStep, setCurrentStep] =
    useState<CheckoutStep | null>("contact");
  const [checkoutStateRestored, setCheckoutStateRestored] = useState(false);
  const sessionIdentity = useSyncExternalStore(subscribeToAuthSession, readAuthSessionIdentity, () => null);
  const guestLegal = useLegalAcceptances(LEGAL_DOCUMENT_TYPES, !sessionIdentity && currentStep === "payment", "woden_checkout_legal");

  const [preview, setPreview] =
    useState<CheckoutPreviewResponse | null>(null);

  const [deliveryType, setDeliveryType] = useState<
    "HOME_DELIVERY" | "STORE_PICKUP"
  >("HOME_DELIVERY");

  const [contact, setContact] = useState<ContactData>({
    fullName: "",
    email: "",
    dui: "",
    phone: "",
  });

  const [shipping, setShipping] = useState<ShippingData>({
    departmentId: "",
    districtId: "",
    addressLine: "",
    city: "",
    branchId: "",
    saveInfo: false,
  });

  const [completedSteps, setCompletedSteps] =
    useState<Set<CheckoutStep>>(new Set());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);

  const [isSubmitting, setIsSubmitting] =
    useState(false);

  const [checkoutError, setCheckoutError] =
    useState<string | null>(null);
  const [validationDialog, setValidationDialog] = useState<{
    message: string;
    step: CheckoutStep;
    fieldId?: string;
  } | null>(null);
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);

  const [buyNowSelection, setBuyNowSelection] =
    useState<BuyNowSelection | null>(null);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("woden_checkout_state");

      if (raw) {
        const saved = JSON.parse(raw) as {
          contact?: ContactData;
          shipping?: ShippingData;
          deliveryType?: "HOME_DELIVERY" | "STORE_PICKUP";
          currentStep?: CheckoutStep | null;
          completedSteps?: CheckoutStep[];
          paymentMethod?: PaymentMethod | null;
        };

        if (saved.contact) setContact(saved.contact);
        if (saved.shipping) setShipping(saved.shipping);

        if (
          saved.deliveryType === "HOME_DELIVERY" ||
          saved.deliveryType === "STORE_PICKUP"
        ) {
          setDeliveryType(saved.deliveryType);
        }

        if (
          saved.currentStep === null ||
          (saved.currentStep && STEP_ORDER.includes(saved.currentStep))
        ) {
          setCurrentStep(saved.currentStep);
        }

        if (Array.isArray(saved.completedSteps)) {
          setCompletedSteps(
            new Set(saved.completedSteps.filter((step) => STEP_ORDER.includes(step))),
          );
        }

        if (
          saved.paymentMethod === "CARD" ||
          saved.paymentMethod === "PAY_AT_STORE"
        ) {
          setPaymentMethod(saved.paymentMethod);
        }
      }
    } catch {
      sessionStorage.removeItem("woden_checkout_state");
    }

    setCheckoutStateRestored(true);
  }, []);

  useEffect(() => {
    if (!checkoutStateRestored) return;

    sessionStorage.setItem(
      "woden_checkout_state",
      JSON.stringify({
        contact,
        shipping,
        deliveryType,
        currentStep,
        completedSteps: Array.from(completedSteps),
        paymentMethod,
      }),
    );
  }, [
    checkoutStateRestored,
    contact,
    shipping,
    deliveryType,
    currentStep,
    completedSteps,
    paymentMethod,
  ]);
  const showValidationError = (
    message: string,
    step: CheckoutStep,
    fieldId?: string,
  ) => {
    setValidationDialog({ message, step, fieldId });
  };

  useEffect(() => {
    if (!pendingFocusId || !currentStep) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(pendingFocusId)?.focus();
      setPendingFocusId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentStep, pendingFocusId]);

  const acceptValidationError = () => {
    if (!validationDialog) return;
    setCurrentStep(validationDialog.step);
    setPendingFocusId(validationDialog.fieldId ?? null);
    setValidationDialog(null);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("source") === "buy-now") {
      const selection = readBuyNowSelection();
      setBuyNowSelection(selection);
      if (!selection) {
        setCheckoutError(
          "No encontramos el producto seleccionado. Vuelve al catÃ¡logo e intenta nuevamente.",
        );
      }
    }
  }, []);

  /*
   * Una sola Idempotency-Key por intento
   * de checkout.
   */
  const [idempotencyKey] = useState(
    () => crypto.randomUUID(),
  );

  const previewRequest = useMemo<CheckoutPreviewRequest>(() => ({
    source: buyNowSelection ? "BUY_NOW" : "CART",

    ...(buyNowSelection
      ? { items: [buyNowSelection.item] }
      : {}),

    contact,

    deliveryType,

    delivery:
      deliveryType === "HOME_DELIVERY"
        ? {
            departmentId: shipping.departmentId,
            districtId: shipping.districtId,
            city: shipping.city,
            addressLine: shipping.addressLine,
          }
        : {
            branchId: shipping.branchId,
          },

    paymentMethod: "CARD",
  }), [buyNowSelection, contact, deliveryType, shipping]);

  const buyNowSubtotal = buyNowSelection
    ? buyNowSelection.originalUnitPrice * buyNowSelection.item.quantity
    : 0;
  const buyNowTotal = buyNowSelection
    ? buyNowSelection.unitPrice * buyNowSelection.item.quantity
    : 0;
  const fallbackProductTotal = buyNowSelection
    ? buyNowTotal
    : total;
  const fallbackShippingTotal = deliveryType === "HOME_DELIVERY"
    ? 4
    : 0;
  const cartSummary: CheckoutPreviewResponse = {
    subtotal: (buyNowSelection ? buyNowSubtotal : subtotal).toFixed(2),
    discountTotal: (buyNowSelection
      ? Math.max(0, buyNowSubtotal - buyNowTotal)
      : discountTotal
    ).toFixed(2),
    shippingTotal: fallbackShippingTotal.toFixed(2),
    total: (fallbackProductTotal + fallbackShippingTotal).toFixed(2),
    freeShippingApplied: deliveryType === "STORE_PICKUP",
  };

  const summaryItems: CheckoutSummaryItem[] = buyNowSelection
    ? [
        {
          id: buyNowSelection.item.variantId,
          name: buyNowSelection.productName,
          imageUrl: buyNowSelection.imageUrl,
          quantity: buyNowSelection.item.quantity,
          total:
            buyNowSelection.unitPrice *
            buyNowSelection.item.quantity,
        },
      ]
    : items.map((item) => ({
        id: item.id,
        name: item.nombre,
        imageUrl: item.imagenUrl,
        quantity: item.quantity,
        total: item.totalLinea,
      }));

  useEffect(() => {
    // Al iniciar sesiÃ³n o registrarse, el carrito de invitado se fusiona con
    // el carrito del cliente. No solicitar el preview hasta que esa
    // sincronizaciÃ³n termine, porque el carrito del cliente todavÃƒÂ­a podrÃƒÂ­a no
    // existir durante ese breve intervalo.
    if (!buyNowSelection && (isSyncing || totalItems === 0)) {
      setPreview(null);
      setCheckoutError(null);
      return;
    }

    const validContact = Boolean(
      contact.fullName.trim() &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim()) &&
      isValidDui(contact.dui) &&
      /^\d{8}$/.test(contact.phone),
    );
    const validDelivery = deliveryType === "HOME_DELIVERY"
      ? Boolean(shipping.departmentId && shipping.districtId && shipping.city.trim() && shipping.addressLine.trim())
      : Boolean(shipping.branchId);

    if (!validContact || !validDelivery) {
      setPreview(null);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void getCheckoutPreview(previewRequest).then(
        (response) => {
          setPreview(response);
          setCheckoutError(null);
        },
        (error: unknown) => {
          setCheckoutError(error instanceof Error ? getCheckoutErrorMessage(error) : "No se pudo actualizar el resumen del pedido.");
        },
      );
    }, 300);

    return () => window.clearTimeout(timeoutId);
  }, [
    buyNowSelection,
    contact,
    deliveryType,
    isSyncing,
    previewRequest,
    shipping,
    totalItems,
  ]);

    const validateCheckoutDetails = (): boolean => {
    const contactErrors = validateContact(contact);
    const contactOrder: (keyof ContactData)[] = [
      "fullName", "email", "dui", "phone",
    ];
    const invalidContact = contactOrder.find((field) => contactErrors[field]);

    if (invalidContact) {
      showValidationError(
        contactErrors[invalidContact]!,
        "contact",
        invalidContact,
      );
      return false;
    }

    if (deliveryType === "STORE_PICKUP") {
      if (!shipping.branchId) {
        showValidationError(
          "Elige la sucursal donde quieres retirar tu pedido.",
          "shipping",
          "branchId",
        );
        return false;
      }
    } else {
      const requiredShippingFields = [
        { value: shipping.departmentId, id: "departmentId", message: "Selecciona el departamento de entrega." },
        { value: shipping.districtId, id: "districtId", message: "Selecciona el distrito de entrega." },
        { value: shipping.addressLine.trim(), id: "addressLine", message: "Ingresa la direcciÃ³n de entrega." },
        { value: shipping.city.trim(), id: "city", message: "Ingresa la ciudad de entrega." },
      ];

      const missingField = requiredShippingFields.find((field) => !field.value);

      if (missingField) {
        showValidationError(
          missingField.message,
          "shipping",
          missingField.id,
        );
        return false;
      }
    }

    return true;
  };

  const continueToPayment = () => {
    if (!validateCheckoutDetails()) return;

    setCompletedSteps(new Set(["contact", "shipping"]));
    setCurrentStep("payment");
  };
  const handleFinalCheckout = async (payment: PaymentData | null) => {
    if (isSubmitting) return;
    if (!validateCheckoutDetails()) return;
    if (!payment) {
      showValidationError("Selecciona un mÃ©todo de pago para continuar.", "payment");
      return;
    }
    if (payment.method === "PAY_AT_STORE" && deliveryType !== "STORE_PICKUP") {
      showValidationError("Para pagar en el local, selecciona Retiro en tienda.", "shipping");
      return;
    }

    setIsSubmitting(true);
    setCheckoutError(null);

    try {
      const isAuthenticated = Boolean(readAccessToken());
      if (!isAuthenticated && !guestLegal.ready) {
        showValidationError("Acepta los documentos legales para finalizar la compra.", "payment");
        return;
      }
      const customerType = isAuthenticated
        ? ("REGISTERED" as const)
        : ("GUEST" as const);
      const paymentMethod = payment.method === "PAY_AT_STORE"
        ? ("PAY_AT_STORE" as const)
        : ("CARD" as const);
      const checkoutData = {
        customerType,
        ...(!isAuthenticated ? { legalAcceptances: guestLegal.acceptances } : {}),
        contact,
        deliveryType,
        delivery:
          deliveryType === "HOME_DELIVERY"
            ? {
                departmentId: shipping.departmentId,
                districtId: shipping.districtId,
                city: shipping.city,
                addressLine: shipping.addressLine,
              }
            : {
                branchId: shipping.branchId,
              },
        paymentMethod,
        saveAddress: shipping.saveInfo,
        ...(payment.method === "CARD" &&
        payment.card
          ? {
              card: payment.card,
            }
          : {}),
      };
      const checkoutRequest: CheckoutRequest = buyNowSelection
        ? {
            ...checkoutData,
            source: "BUY_NOW",
            items: [buyNowSelection.item],
          }
        : {
            ...checkoutData,
            source: "CART",
          };

      const response = await createCheckout(
        checkoutRequest,
        idempotencyKey,
      );

      /*
       * Guardar el token del invitado temporalmente.
       * Nunca se agrega a la URL ni se imprime en consola.
       */
      if (response.guestOrderAccessToken) {
        sessionStorage.setItem(
          "guestOrderAccessToken",
          response.guestOrderAccessToken,
        );
      }

      /*
       * La orden fue creada correctamente.
       * Ahora se limpia el carrito.
       */
      if (buyNowSelection) {
        clearBuyNowSelection();
      } else {
        await clearCart();
      }

      sessionStorage.removeItem("woden_checkout_state");

      /*
       * Ir a la pantalla de confirmaciÃ³n.
       * El token NO viaja por la URL.
       */
      router.push(
        `/checkout/confirmacion?orderNumber=${encodeURIComponent(
          response.orderNumber,
        )}&customerType=${isAuthenticated ? "AUTHENTICATED" : "GUEST"}`,
      );
    } catch (error) {
      if (error instanceof CheckoutError && error.code === "LEGAL_DOCUMENT_VERSION_CHANGED") {
        guestLegal.reload();
        showValidationError(
          "Se actualizaron los documentos legales. Revisa los cambios y confirma la nueva versiÃ³n.",
          "payment",
        );
        return;
      }

      if (error instanceof CheckoutError && error.code === "LEGAL_REACCEPTANCE_REQUIRED") {
        window.dispatchEvent(new Event(LEGAL_ACCEPTANCE_REQUIRED_EVENT));
        showValidationError(
          "Acepta los documentos pendientes antes de volver a finalizar la compra.",
          "payment",
        );
        return;
      }

      if (error instanceof CheckoutError && error.code === "PRICE_CHANGED") {
        let message = "El precio de uno o mÃ¡s productos cambiÃ³. Revisa el resumen e intenta nuevamente.";

        try {
          const updatedPreview = await getCheckoutPreview(previewRequest);
          setPreview(updatedPreview);
        } catch {
          message = "Los precios cambiaron y no se pudieron actualizar. Intenta nuevamente.";
        }

        showValidationError(message, "payment");
        return;
      }

      if (error instanceof CheckoutError && error.code === "STOCK_INSUFFICIENT") {
        showValidationError(
          "No hay stock suficiente para completar la compra. Revisa tu carrito e intenta nuevamente.",
          "payment",
        );
        return;
      }

      if (error instanceof CheckoutError) {
        showValidationError(getCheckoutErrorMessage(error), "payment");
        return;
      }

      showValidationError(
        "OcurriÃ³ un error al procesar la compra. Intenta nuevamente.",
        "payment",
      );    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleStep = (
    step: CheckoutStep,
  ) => {
    setCurrentStep((previous) =>
      previous === step
        ? null
        : step,
    );
  };


  return (
    <main className="min-h-screen bg-[#f8f7f4]">
      <div className="mx-auto max-w-[1280px] px-5 py-12 sm:px-8 lg:px-10">
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">

          <section className="flex flex-col gap-5">

            {checkoutError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {checkoutError}
              </div>
            )}

            {STEP_ORDER.map(
              (step, index) => (
                <AccordionStep
                  key={step}
                  index={index + 1}
                  title={STEP_TITLES[step]}
                  isOpen={
                    currentStep === step
                  }
                  isComplete={completedSteps.has(
                    step,
                  )}
                  onToggle={() =>
                    toggleStep(step)
                  }
                >
                  {step === "contact" && (
                    <div hidden={currentStep !== "contact"}>
                      {checkoutStateRestored && (
                        <CheckoutContact
                          initialData={contact}
                          onDataChange={setContact}
                        />
                      )}
                    </div>
                  )}

                  {step === "shipping" && (
                    <div hidden={currentStep !== "shipping"}>
                      {checkoutStateRestored && (
                        <CheckoutShipping
                          deliveryType={deliveryType}
                          onDeliveryTypeChange={setDeliveryType}
                          initialData={shipping}
                          onDataChange={setShipping}
                        />
                      )}
                    </div>
                  )}

                  {step === "payment" && (
                    <div hidden={currentStep !== "payment"}>
                      {checkoutStateRestored && (
                        <CheckoutPayment
                          initialMethod={paymentMethod}
                          onMethodChange={setPaymentMethod}
                          onContinue={handleFinalCheckout}
            onValidationError={(message, fieldId) =>
              showValidationError(message, "payment", fieldId)
            }
                          isSubmitting={isSubmitting}
                        confirmationFields={!sessionIdentity && (
                          <LegalAcceptanceFields
                            legal={guestLegal}
                            disabled={isSubmitting}
                            returnTo={buyNowSelection ? "/checkout?source=buy-now" : "/checkout"}
                          />
                        )}
                        />
                      )}
                    </div>
                  )}
                </AccordionStep>
              ),
            )}
          </section>

          <CheckoutSummary
            preview={preview ?? cartSummary}
            items={summaryItems}
            onContinue={continueToPayment}
          />

        </div>
      </div>
    <CheckoutErrorDialog open={Boolean(validationDialog)} message={validationDialog?.message ?? ""} onAccept={acceptValidationError} />
      </main>
  );
}



