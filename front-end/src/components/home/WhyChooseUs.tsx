import Image from "next/image";
import { Clock3, Sparkles, Star, UserRound, type LucideIcon } from "lucide-react";

type BrandPillar = {
  title: string;
  description: string;
  Icon: LucideIcon;
};

const brandPillars: BrandPillar[] = [
  {
    title: "Cita puntual, sin esperas",
    description: "Agenda por WhatsApp y te atendemos a la hora acordada.",
    Icon: Clock3,
  },
  {
    title: "Asesoría personalizada",
    description: "Analizamos tu cabello y tu tono de piel antes de proponerte un cambio.",
    Icon: UserRound,
  },
  {
    title: "Productos profesionales",
    description: "Trabajamos con marcas de alta gama que cuidan la fibra capilar.",
    Icon: Star,
  },
  {
    title: "Satisfacción garantizada",
    description: "Si el resultado no te convence, lo ajustamos sin costo adicional.",
    Icon: Sparkles,
  },
];

export default function WhyChooseUs() {
  return (
    <section aria-labelledby="why-choose-us-title" className="bg-brand-surface">
      <div className="mx-auto grid w-full max-w-[1280px] gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:gap-12 lg:px-8 lg:py-20">
        <div className="min-w-0">
          <h2 id="why-choose-us-title" className="home-section-title text-brand-text-oscuro">
            ¿Por qué elegirnos?
          </h2>
          <p className="mt-4 max-w-xl text-base font-medium leading-8 tracking-wide text-brand-text-muted sm:text-lg">
            Cada clienta sale del salón con un look pensado para ella: su tipo de cabello, su rostro y su rutina diaria.
          </p>

          <div className="mt-12 grid gap-x-8 gap-y-8 sm:grid-cols-2">
            {brandPillars.map(({ title, description, Icon }) => (
              <article key={title} className="min-w-0">
                <span className="relative mb-3 inline-flex h-10 w-14 items-center justify-center text-brand-primary">
                  <span aria-hidden="true" className="absolute right-0 h-10 w-10 rounded-full bg-brand-text-oscuro/10" />
                  <Icon aria-hidden="true" className="relative h-8 w-8" strokeWidth={1.3} />
                </span>
                <h3 className="font-sans text-base font-medium leading-6 tracking-wide text-brand-text-oscuro">
                  {title}
                </h3>
                <p className="mt-2 text-base leading-6 tracking-wide text-brand-text-muted">
                  {description}
                </p>
              </article>
            ))}
          </div>
        </div>

        <div className="relative mx-auto aspect-[0.84] w-full max-w-[520px] overflow-hidden rounded-2xl bg-brand-surface-muted lg:ml-auto lg:mr-0">
          <Image
            src="/images/home/cocoa-salon-2021.jpg"
            alt="Profesional de Cocoa Salón con herramientas de peinado en el salón"
            fill
            sizes="(min-width: 1280px) 520px, (min-width: 1024px) 44vw, (min-width: 640px) 520px, 100vw"
            className="object-cover object-top"
          />
        </div>
      </div>
    </section>
  );
}
