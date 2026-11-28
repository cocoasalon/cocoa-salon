"use client";

import { useEffect, useRef, useState } from "react";
import {
  readAccessToken,
  readSessionUser,
} from "@/lib/auth-session";
import { isValidDui } from "@/lib/validations/dui";

export interface ContactData {
  fullName: string;
  email: string;
  dui: string;
  phone: string;
}

export type ContactErrors = Partial<Record<keyof ContactData, string>>;

interface CheckoutContactProps {
  onDataChange?: (data: ContactData) => void;
  initialData?: ContactData;
}

export function validateContact(data: ContactData): ContactErrors {
  const errors: ContactErrors = {};

  if (!data.fullName.trim()) {
    errors.fullName = "Ingresa tu nombre completo";
  }

  if (!data.email.trim()) {
    errors.email = "Ingresa tu correo electrónico.";
  } else if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())
  ) {
    errors.email =
      "Revisa tu correo. EscrÃ­belo como nombre@dominio.com.";
  }

  if (!isValidDui(data.dui)) {
    errors.dui =
      data.dui.length === 9
        ? "El DUI ingresado no es válido"
        : "Ingresa los 9 dígitos de tu DUI";
  }

  if (!data.phone.trim()) {
    errors.phone = "Número de teléfono para continuar.";
  } else if (!/^\d{8}$/.test(data.phone.trim())) {
    errors.phone =
      "Revisa tu número de teléfono. Si es de El Salvador, escrÃ­belo con 8 dÃ­gitos, por ejemplo, 71234567.";
  }

  return errors;
}
export default function CheckoutContact({ onDataChange, initialData }: CheckoutContactProps) {
  const [data, setData] = useState<ContactData>(initialData ?? {
    fullName: "",
    email: "",
    dui: "",
    phone: "",
  });

  const [touched, setTouched] = useState<
    Partial<Record<keyof ContactData, boolean>>
  >({});

  const [loadingUser, setLoadingUser] = useState(true);

  const errors = validateContact(data);

  useEffect(() => {
    onDataChange?.(data);
  }, [data, onDataChange]);

  const initialDataRef = useRef(initialData);

  useEffect(() => {
    const savedContact = initialDataRef.current;

    if (savedContact && Object.values(savedContact).some((value) => value.trim())) {
      setLoadingUser(false);
      return;
    }

    if (!readAccessToken()) {
      setLoadingUser(false);
      return;
    }

    const user = readSessionUser();

    if (user) {
      const sessionUser = user as typeof user & {
        fullName?: string;
        dui?: string;
        phone?: string;
      };

      setData({
        fullName: sessionUser.fullName ?? sessionUser.nombre ?? "",
        email: sessionUser.email ?? "",
        dui: (sessionUser.dui ?? "").replace(/\D/g, "").slice(0, 9),
        phone: (sessionUser.phone ?? "").replace(/\D/g, "").slice(-8),
      });
    }

    setLoadingUser(false);
  }, []);

  const isFieldInvalid = (
    field: keyof ContactData,
  ) => {
    return (
      Boolean(touched[field]) &&
      Boolean(errors[field])
    );
  };

  const update = (
    field: keyof ContactData,
    value: string,
  ) => {
    /*
     * El teléfono solamente permite números
     * y máximo 8 dÃƒÂ­gitos.
     */
    if (field === "phone") {
      value = value
        .replace(/\D/g, "")
        .slice(0, 8);
    }

    if (field === "dui") {
      value = value
        .replace(/\D/g, "")
        .slice(0, 9);
    }

    setData((prev) => ({
      ...prev,
      [field]: value,
    }));

    /*
     * Al escribir teléfono hacemos que el error
     * aparezca inmediatamente.
     */
  };

  const markTouched = (
    field: keyof ContactData,
  ) => {
    setTouched((prev) => ({
      ...prev,
      [field]: true,
    }));
  };

  if (loadingUser) {
    return (
      <div className="flex flex-col gap-5">
        <div className="h-[50px] animate-pulse rounded-md bg-gray-100" />
        <div className="h-[50px] animate-pulse rounded-md bg-gray-100" />
        <div className="h-[50px] animate-pulse rounded-md bg-gray-100" />
        <div className="h-[50px] animate-pulse rounded-md bg-gray-100" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <TextField
        id="fullName"
        label="Nombre completo"
        value={data.fullName}
        error={
          isFieldInvalid("fullName")
            ? errors.fullName
            : undefined
        }
        onChange={(value) =>
          update("fullName", value)
        }
        onBlur={() =>
          markTouched("fullName")
        }
      />

      <TextField
        id="email"
        label="Correo electrónico"
        type="email"
        value={data.email}
        error={
          isFieldInvalid("email")
            ? errors.email
            : undefined
        }
        onChange={(value) =>
          update("email", value)
        }
        onBlur={() =>
          markTouched("email")
        }
      />

      <TextField
        id="dui"
        label="Número de identificación"
        inputMode="numeric"
        maxLength={9}
        value={data.dui}
        error={
          isFieldInvalid("dui")
            ? errors.dui
            : undefined
        }
        onChange={(value) =>
          update("dui", value)
        }
        onBlur={() =>
          markTouched("dui")
        }
      />

      <TextField
        id="phone"
        label="Número de teléfono"
        required
        value={data.phone}
        error={
          isFieldInvalid("phone")
            ? errors.phone
            : undefined
        }
        onChange={(value) =>
          update("phone", value)
        }
        onBlur={() =>
          markTouched("phone")
        }
      />
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  error,
  type = "text",
  inputMode,
  maxLength,
  required,
  onChange,
  onBlur,
}: {
  label: string;
  id: string;
  value: string;
  error?: string;
  type?: string;
  inputMode?: "numeric";
  maxLength?: number;
  required?: boolean;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  return (
    <div>
      <input
        id={id}
        type={type}
        inputMode={inputMode}
        maxLength={maxLength}
        value={value}
        placeholder={label}
        onChange={(e) =>
          onChange(e.target.value)
        }
        onBlur={onBlur}
        aria-invalid={Boolean(error)}
        aria-required={required}
        className={`w-full rounded-md border bg-white px-4 py-3.5 text-sm text-[#29251f] placeholder:text-[#a49a87] transition-colors focus:outline-none focus:ring-2 ${
          error
            ? "border-red-400 focus:ring-red-100"
            : "border-[#dedbd3] focus:border-[#c5a45d] focus:ring-[#c5a45d]/15"
        }`}
      />

      {error && (
        <p className="mt-1 text-xs text-red-500">
          {error}
        </p>
      )}
    </div>
  );
}





