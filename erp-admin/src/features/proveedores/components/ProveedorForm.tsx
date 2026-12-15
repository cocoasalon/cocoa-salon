"use client";

import { useId, useRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Input from "@/components/ui/Input";
import { createSupplierSchema, type SupplierForm } from "../schemas/supplierSchema";
import type { Proveedor } from "../types/proveedor.types";
import { ProveedorServiceError } from "../errors/proveedor-service.error";

interface ProveedorFormProps {
  provider?: Proveedor;
  loading: boolean;
  onSubmit: (data: SupplierForm) => Promise<void>;
  onCancel: () => void;
}

const SERVER_FIELDS: Record<string, keyof SupplierForm> = {
  name: "companyName", contactName: "contactName", phone: "phone",
  email: "email", address: "address",
};

function getLocalPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("503") ? digits.slice(3) : digits;
}

export function ProveedorForm({ provider, loading, onSubmit, onCancel }: ProveedorFormProps) {
  const id = useId();
  const submittingRef = useRef(false);
  const { register, control, handleSubmit, setError, clearErrors, formState: { errors, isValid, isSubmitting } } = useForm<SupplierForm>({
    resolver: zodResolver(createSupplierSchema(provider && {
      companyName: provider.provider, contactName: provider.contactName,
    })),
    mode: "onChange",
    defaultValues: {
      companyName: provider?.provider ?? "", contactName: provider?.contactName ?? "",
      phone: getLocalPhone(provider?.phone ?? ""), email: provider?.email ?? "",
      address: provider?.address ?? "",
    },
  });
  const address = useWatch({ control, name: "address" });
  const pending = loading || isSubmitting;

  const submit = async (data: SupplierForm) => {
    if (submittingRef.current || loading) return;
    submittingRef.current = true;
    clearErrors("root.server");
    try {
      await onSubmit(data);
    } catch (error) {
      let hasFieldError = false;
      if (error instanceof ProveedorServiceError) {
        for (const detail of error.payload?.details ?? []) {
          const field = SERVER_FIELDS[detail.field];
          if (field && detail.errors.length) {
            setError(field, { type: "server", message: detail.errors.join(" ") });
            hasFieldError = true;
          }
        }
        if (error.status === 409) {
          setError("companyName", { type: "server", message: error.message });
          hasFieldError = true;
        }
      }
      if (!hasFieldError) {
        setError("root.server", {
          type: "server", message: error instanceof Error ? error.message : "No se pudo guardar el proveedor.",
        });
      }
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <form noValidate onSubmit={(event) => { void handleSubmit(submit)(event); }} onChange={() => clearErrors("root.server")} className="flex flex-col">
      <p className="mb-8 text-[18px] text-gray-600">
        {provider ? "Actualiza la información de tu proveedor." : "Registra un nuevo proveedor para gestionar tus productos."}
      </p>
      <fieldset disabled={pending} className="flex min-w-0 max-w-[496px] flex-col gap-7">
        <legend className="mb-5 text-sm font-semibold text-gray-900">Información general</legend>
        <Input id={`${id}-companyName`} label="Nombre de empresa *" required maxLength={150}
          autoComplete="organization" errorMessage={errors.companyName?.message}
          aria-invalid={Boolean(errors.companyName)} aria-describedby={errors.companyName ? `${id}-companyName-error` : undefined}
          {...register("companyName")} />
        <Input id={`${id}-contactName`} label="Nombre de contacto *" required maxLength={150}
          autoComplete="name" errorMessage={errors.contactName?.message}
          aria-invalid={Boolean(errors.contactName)} aria-describedby={errors.contactName ? `${id}-contactName-error` : undefined}
          {...register("contactName")} />
      </fieldset>
      <fieldset disabled={pending} className="mt-7 flex min-w-0 max-w-[496px] flex-col gap-7">
        <legend className="mb-5 text-sm font-semibold text-gray-900">Información de contacto</legend>
        <Input id={`${id}-phone`} label="Teléfono *" required inputMode="numeric" autoComplete="tel-national"
          placeholder="Ej. 75943334" errorMessage={errors.phone?.message}
          helperText={<p id={`${id}-phone-help`} className="text-sm text-gray-500">8 dígitos, sin código de país.</p>}
          aria-invalid={Boolean(errors.phone)} aria-describedby={`${id}-phone-help${errors.phone ? ` ${id}-phone-error` : ""}`}
          {...register("phone")} onInput={(event) => {
            event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "");
          }} />
        <Input id={`${id}-email`} label="Correo electrónico *" required type="email" autoComplete="email" maxLength={150}
          errorMessage={errors.email?.message} aria-invalid={Boolean(errors.email)}
          aria-describedby={errors.email ? `${id}-email-error` : undefined} {...register("email")} />
        <div>
          <label htmlFor={`${id}-address`} className="mb-2 block text-sm font-semibold text-[#2F2F2F]">Dirección *</label>
          <textarea id={`${id}-address`} required autoComplete="street-address" rows={3} maxLength={100}
            aria-invalid={Boolean(errors.address)} aria-describedby={`${id}-address-count${errors.address ? ` ${id}-address-error` : ""}`}
            className={`w-full resize-y rounded-lg border bg-white px-5 py-3 text-base text-[#4A4A4A] outline-none focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 ${errors.address ? "border-[#FF5A5A]" : "border-[#B8BDC8]"}`}
            {...register("address")} />
          <p id={`${id}-address-count`} className="mt-2 text-right text-sm text-gray-500">{address.length}/100 caracteres</p>
          {errors.address && <p id={`${id}-address-error`} role="alert" className="mt-2 text-sm text-[#FF5A5A]">{errors.address.message}</p>}
        </div>
      </fieldset>
      {errors.root?.server && <p role="alert" className="mt-6 text-sm text-[#FF5A5A]">{errors.root.server.message}</p>}
      <div className="mt-12 flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-8">
        <button type="button" onClick={onCancel} disabled={pending}
          className="h-12 w-full rounded-md border border-brand-primary px-6 text-brand-primary transition hover:bg-brand-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-60 sm:w-[206px]">Cancelar</button>
        <button type="submit" disabled={!isValid || pending} aria-busy={pending}
          className="h-12 w-full rounded-md bg-brand-primary px-6 py-2 text-white transition enabled:hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:bg-gray-400 sm:w-[266px]">
          {pending ? "Guardando..." : "Guardar proveedor"}
        </button>
      </div>
    </form>
  );
}
