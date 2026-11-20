"use client";

import { EmptyStateProps } from "./EmptyState.types";

const EmptyState = ({
  image,
  title,
  description,
  helperText,
  buttonText,
  onButtonClick,
  className = "",
}: EmptyStateProps) => {
  return (
    <div
      className={`
        flex
        flex-col
        items-center
        justify-center
        py-10
        px-6
        text-center
        ${className}
      `}
    >
      {/* Imagen */}
      <div
        className="
          mb-8
          flex
          items-center
          justify-center
        "
      >
        <div className="w-[112px] h-[112px] flex items-center justify-center">
          {image}
        </div>
      </div>

      {/* Título */}
      <h2
        className="
          text-[22px]
          font-bold
          leading-[30px]
          text-[#111827]
        "
      >
        {title}
      </h2>

      {/* Descripción */}
      <p
        className="
          mt-2
          max-w-[520px]
          text-[16px]
          leading-[28px]
          text-[#4B5563]
        "
      >
        {description}
      </p>

      {/* Mensaje informativo */}
      {helperText && (
        <div
          className="
            mt-6
            flex
            items-center
            justify-center
            gap-2
            h-[32px]
            rounded-full
            bg-brand-primary/5
            px-4
            text-[12px]
            text-[#6B7280]
          "
        >
          <span
            className="
              flex
              h-[14px]
              w-[14px]
              items-center
              justify-center
              rounded-full
              border
              border-brand-primary
              text-[9px]
              font-bold
              text-brand-primary
            "
          >
            i
          </span>

          {helperText}
        </div>
      )}

      {/* Botón */}
      {buttonText && (
        <button
          type="button"
          onClick={onButtonClick}
          className="
            mt-5
            min-h-11
            px-6
            py-2
            rounded-lg
            bg-brand-primary
            text-[14px]
            font-semibold
            text-brand-text-claro
            transition-colors
            hover:bg-brand-primary-hover
            focus-visible:outline-none
            focus-visible:ring-2
            focus-visible:ring-brand-primary
            focus-visible:ring-offset-2
          "
        >
          {buttonText}
        </button>
      )}
    </div>
  );
};

export default EmptyState;
