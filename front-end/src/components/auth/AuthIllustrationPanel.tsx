import Image from "next/image";

interface AuthIllustrationPanelProps {
  variant?: "login" | "registro";
}

const panelStyles = {
  login: {
    panel:
      "relative h-full min-h-[560px] w-full overflow-hidden bg-brand-primary-soft",
    image: "absolute inset-0",
    imageClass: "object-cover object-top",
    sizes: "(min-width: 1184px) 448px, (min-width: 768px) 40vw, 0px",
  },
  registro: {
    panel:
      "relative h-full min-h-[28rem] w-full max-w-[334px] overflow-hidden rounded-t-full bg-[#f0f3fc]",
    image: "absolute inset-x-[2%] bottom-0 h-[74%]",
    imageClass: "object-contain object-bottom",
    sizes: "(min-width: 768px) 320px, 0px",
  },
} as const;

export function AuthIllustrationPanel({
  variant = "login",
}: AuthIllustrationPanelProps) {
  const styles = panelStyles[variant];

  return (
    <div className={styles.panel}>
      <div className={styles.image}>
        <Image
          src="/images/auth/cocoa-salon.jpg"
          alt="Profesional de Cocoa Salón en el salón de belleza"
          fill
          priority
          sizes={styles.sizes}
          className={styles.imageClass}
        />
      </div>
    </div>
  );
}
