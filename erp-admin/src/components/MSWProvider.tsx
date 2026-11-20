"use client";

import { useEffect, useState } from "react";

interface MSWProviderProps {
  readonly children: React.ReactNode;
}

export function MSWProvider({
  children,
}: MSWProviderProps) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;

    async function enableMocking() {
      const mockingEnabled =
        process.env.NEXT_PUBLIC_API_MOCKING ===
        "enabled";

      if (
        process.env.NODE_ENV !== "development" ||
        !mockingEnabled
      ) {
        if (mounted) {
          setReady(true);
        }

        return;
      }

      const { worker } = await import("@/mocks/browser");

      await worker.start({
        onUnhandledRequest: "warn",
      });

      if (mounted) {
        setReady(true);
      }
    }

    void enableMocking();

    return () => {
      mounted = false;
    };
  }, []);

  if (!ready) {
    return null;
  }

  return <>{children}</>;
}
