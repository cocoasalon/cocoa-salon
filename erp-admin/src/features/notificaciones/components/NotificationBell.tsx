import { Bell } from "lucide-react";

interface NotificationBellProps {
  count?: number;
  onClick?: () => void;
}

export default function NotificationBell({
  count = 0,
  onClick,
}: NotificationBellProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        count > 0
          ? `Notificaciones, ${count} sin leer`
          : "Notificaciones"
      }
      aria-haspopup="true"
      className="relative flex size-10 shrink-0 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-brand-secondary hover:text-brand-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
    >
      <Bell
        size={22}
        strokeWidth={1.8}
        aria-hidden="true"
      />

      {count > 0 && (
        <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-primary px-1 text-[10px] font-semibold text-white ring-2 ring-white">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  );
}
