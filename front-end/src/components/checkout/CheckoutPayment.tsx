"use client";

import { useState, type ReactNode } from "react";
import {
  ChevronRight,
  ChevronDown,
  CreditCard,
} from "lucide-react";

export type PaymentMethod =
  | "PAY_AT_STORE"
  | "CARD";

export interface PaymentData {
  method: PaymentMethod;
  card?: {
    number: string;
    holderName: string;
    expiration: string;
    cvv: string;
    brand: "VISA" | "MASTERCARD" | null;
  };
}

interface CheckoutPaymentProps {
  onContinue?: (payment: PaymentData | null) => void;
  onValidationError?: (message: string, fieldId: string) => void;
  isSubmitting?: boolean;
  confirmationFields?: ReactNode;
  initialMethod?: PaymentMethod | null;
  onMethodChange?: (method: PaymentMethod) => void;
}

export default function CheckoutPayment({
  onContinue,
  onValidationError,
  isSubmitting = false,
  confirmationFields,
  initialMethod,
  onMethodChange,
}: CheckoutPaymentProps) {
  const [method, setMethod] =
    useState<PaymentMethod | null>(initialMethod ?? null);

  const [cardNumber, setCardNumber] =
    useState("");

  const [holderName, setHolderName] =
    useState("");

  const [expiration, setExpiration] =
    useState("");

  const [cvv, setCvv] =
    useState("");

  const [errors, setErrors] = useState<{
    cardNumber?: string;
    holderName?: string;
    expiration?: string;
    cvv?: string;
  }>({});

  const selectMethod = (
    next: PaymentMethod,
  ) => {
    setMethod(next);
    onMethodChange?.(next);
    setErrors({});
  };

  const handleCardNumberChange = (
    value: string,
  ) => {
    const numbersOnly = value
      .replace(/\D/g, "")
      .slice(0, 16);

    const formatted = numbersOnly
      .replace(/(.{4})/g, "$1 ")
      .trim();

    setCardNumber(formatted);

    if (errors.cardNumber) {
      setErrors((previous) => ({
        ...previous,
        cardNumber: undefined,
      }));
    }
  };

  const getCardBrand = (
    value: string,
  ): "VISA" | "MASTERCARD" | null => {
    const firstDigit =
      value.replace(/\D/g, "")[0];

    if (firstDigit === "4") {
      return "VISA";
    }

    if (firstDigit === "5") {
      return "MASTERCARD";
    }

    return null;
  };

  const cardBrand =
    getCardBrand(cardNumber);

  const handleExpirationChange = (
    value: string,
  ) => {
    const numbersOnly = value
      .replace(/\D/g, "")
      .slice(0, 4);

    let formatted = numbersOnly;

    if (numbersOnly.length > 2) {
      formatted =
        numbersOnly.slice(0, 2) +
        "/" +
        numbersOnly.slice(2);
    }

    setExpiration(formatted);

    if (errors.expiration) {
      setErrors((previous) => ({
        ...previous,
        expiration: undefined,
      }));
    }
  };


  const isValidExpiration = (value: string): boolean => {
  const match = value.match(/^(\d{2})\/(\d{2})$/);

  if (!match) return false;

  const month = Number(match[1]);
  const year = Number(match[2]);

  if (month < 1 || month > 12) {
    return false;
  }

  const currentDate = new Date();

  const currentYear =
    currentDate.getFullYear() % 100;

  const currentMonth =
    currentDate.getMonth() + 1;

  if (year < currentYear) {
    return false;
  }

  if (
    year === currentYear &&
    month < currentMonth
  ) {
    return false;
  }

  return true;
};

  const handleContinue = () => {
    if (!onContinue) return;
    if (!method) {
      onContinue(null);
      return;
    }

    /*
     * Pago en local:
     * no necesita datos de tarjeta.
     */
    if (method === "PAY_AT_STORE") {
      onContinue({
        method: "PAY_AT_STORE",
      });

      return;
    }

    /*
     * ValidaciÃ³n simulada de tarjeta.
     * No existe lÃ³gica bancaria real.
     */
    const newErrors: {
      cardNumber?: string;
      holderName?: string;
      expiration?: string;
      cvv?: string;
    } = {};

    if (!cardNumber.trim()) {
      newErrors.cardNumber =
        "Ingresa el nÃºmero de tarjeta";
    }

    if (!holderName.trim()) {
      newErrors.holderName =
        "Ingresa el nombre de la tarjeta";
    }

    if (!expiration.trim()) {
  newErrors.expiration =
    "Ingresa la fecha de vencimiento";
} else if (!isValidExpiration(expiration)) {
  newErrors.expiration =
    "Ingresa una fecha de vencimiento vÃ¡lida";
}

    if (!cvv.trim()) {
      newErrors.cvv =
        "Ingresa el cÃ³digo de seguridad";
    }

    setErrors(newErrors);

    /*
     * Si falta algÃºn campo,
     * no avanzamos.
     */
    if (Object.keys(newErrors).length > 0) {
      const firstInvalidField = (
        ["cardNumber", "holderName", "expiration", "cvv"] as const
      ).find((field) => Boolean(newErrors[field]));

      if (firstInvalidField) {
        onValidationError?.(
          newErrors[firstInvalidField]!,
          firstInvalidField,
        );
      }

      return;
    }

    const paymentData: PaymentData = {
      method: "CARD",
      card: {
        number: cardNumber.replace(/\s/g, ""),
        holderName,
        expiration,
        cvv,
        brand: cardBrand,
      },
    };

    onContinue(paymentData);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium text-gray-700">
        Selecciona tu forma de pago
      </p>

      <MethodRow
        label="Pago en local"
        expanded={
          method === "PAY_AT_STORE"
        }
        onClick={() =>
          selectMethod("PAY_AT_STORE")
        }
      />

      <MethodRow
        label="Pago con tarjeta"
        expanded={method === "CARD"}
        onClick={() =>
          selectMethod("CARD")
        }
      >
        <div className="mt-4 rounded-md border border-gray-200 p-4">
          <p className="mb-3 text-sm font-semibold text-gray-800">
            Tarjeta de Crédito/Débito
          </p>

          <div className="flex flex-col gap-3">
            <TextInput
              id="cardNumber"
              label="Número de tarjeta"
              placeholder="1234 5678 9012 4521"
              value={cardNumber}
              error={errors.cardNumber}
              onChange={
                handleCardNumberChange
              }
              icon={
                <div className="flex items-center gap-2">
                  {cardBrand && (
                    <span className="text-xs font-semibold text-gray-600">
                      {cardBrand}
                    </span>
                  )}

                  <CreditCard
                    className="h-4 w-4 text-gray-400"
                    aria-hidden="true"
                  />
                </div>
              }
            />

            <TextInput
              id="holderName"
              label="Nombre en la tarjeta"
              placeholder="Nombre completo como aparece en la tarjeta"
              value={holderName}
              error={errors.holderName}
              onChange={(value) => {
                setHolderName(value);

                if (errors.holderName) {
                  setErrors((previous) => ({
                    ...previous,
                    holderName: undefined,
                  }));
                }
              }}
            />

            <div className="grid grid-cols-2 gap-3">
              <TextInput
              id="expiration"
                label="Fecha de vencimiento"
                placeholder="MM / AA"
                value={expiration}
                error={errors.expiration}
                maxLength={5}
                onChange={
                  handleExpirationChange
                }
              />

              <TextInput
              id="cvv"
                label="Código de seguridad"
                placeholder="123"
                value={cvv}
                error={errors.cvv}
                maxLength={4}
                onChange={(value) => {
                  setCvv(
                    value
                      .replace(/\D/g, "")
                      .slice(0, 4),
                  );

                  if (errors.cvv) {
                    setErrors((previous) => ({
                      ...previous,
                      cvv: undefined,
                    }));
                  }
                }}
              />
            </div>
          </div>
        </div>
      </MethodRow>

      {method && confirmationFields}
      <button
    type="button"
    onClick={handleContinue}
    disabled={isSubmitting}
    className={`mt-2 w-full rounded-md py-3 text-sm font-medium text-white transition ${
      isSubmitting
        ? "cursor-not-allowed bg-gray-400"
        : "bg-brand-primary hover:bg-brand-primary-hover"
    }`}
  >
    {isSubmitting
      ? "Procesando compra..."
      : "Finalizar compra"}
  </button>
    </div>
  );
}

function MethodRow({
  label,
  disabled,
  expanded,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  expanded: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-md border ${
        expanded
          ? "border-[#c5a45d]"
          : "border-[#dedbd3]"
      }`}
    >
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-expanded={expanded}
        className={`flex w-full items-center justify-between px-4 py-3 text-left text-sm ${
          disabled
            ? "cursor-not-allowed text-gray-400"
            : "text-gray-700"
        }`}
      >
        {label}

        {expanded ? (
          <ChevronDown
            className="h-4 w-4 text-brand-primary"
            aria-hidden="true"
          />
        ) : (
          <ChevronRight
            className="h-4 w-4 text-gray-400"
            aria-hidden="true"
          />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-4">
          {children}
        </div>
      )}
    </div>
  );
}

function TextInput({
  id,
  label,
  placeholder,
  value,
  error,
  icon,
  maxLength,
  onChange,
}: {
  label: string;
  id: string;
  placeholder?: string;
  value: string;
  error?: string;
  icon?: React.ReactNode;
  maxLength?: number;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs text-gray-900">
        {label}
      </label>

      <div className="relative">
        <input
          id={id}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) =>
            onChange(e.target.value)
          }
          aria-invalid={Boolean(error)}
          className={`w-full rounded-md border bg-white px-4 py-3.5 text-sm text-[#29251f] placeholder:text-[#a49a87] transition-colors focus:outline-none focus:ring-2 ${
            icon ? "pr-20" : ""
          } ${
            error
              ? "border-red-400 focus:border-red-400 focus:ring-red-100"
              : "border-[#dedbd3] focus:border-[#c5a45d] focus:ring-brand-primary/15"
          }`}
        />

        {icon && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2">
            {icon}
          </span>
        )}
      </div>

      {error && (
        <p className="mt-1 text-xs text-red-500">
          {error}
        </p>
      )}
    </div>
  );
}




