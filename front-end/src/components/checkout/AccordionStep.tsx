"use client";

import type { ReactNode } from "react";
import { ChevronDown, Check } from "lucide-react";

interface AccordionStepProps {
  index: number;
  title: string;
  isOpen: boolean;
  isComplete: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export default function AccordionStep({
  index,
  title,
  isOpen,
  isComplete,
  onToggle,
  children,
}: AccordionStepProps) {
  const panelId = `checkout-step-panel-${index}`;
  const headerId = `checkout-step-header-${index}`;

  return (
    <div className="overflow-hidden rounded-md border border-[#dedbd3] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.025)]">
      <h3 className="m-0">
        <button
          id={headerId}
          type="button"
          aria-expanded={isOpen}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex w-full items-center justify-between gap-4 px-5 py-5 text-left transition-colors hover:bg-[#fcfaf6] sm:px-7"
        >
          <span className="flex items-center gap-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#c5a45d] bg-[#c5a45d] text-lg font-bold text-white">
              {isComplete && !isOpen ? (
                <Check className="h-5 w-5" aria-hidden="true" />
              ) : (
                index
              )}
            </span>

            <span className="font-serif text-lg font-semibold tracking-wide text-[#29251f] sm:text-xl">
              {title}
            </span>
          </span>

          <ChevronDown
            className={`h-5 w-5 shrink-0 text-[#8b7955] transition-transform duration-200 ${
              isOpen ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>
      </h3>

      <div
        id={panelId}
        role="region"
        aria-labelledby={headerId}
        hidden={!isOpen}
        className="border-t border-[#eeeae2] px-5 py-6 sm:px-7"
      >
        {children}
      </div>
    </div>
  );
}
