"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { VibedMode } from "@/lib/api-types";
import { serializeClientRefCookie } from "@/lib/client-ref";

type SessionContextValue = {
  ready: boolean;
  mode: VibedMode;
  apiBase: string;
  clientRef: string;
  activeCardId: string | null;
  setActiveCardId: (cardId: string | null) => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

function makeClientRef(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `user_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  return `user_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [clientRef, setClientRef] = useState("");
  const [activeCardId, setActiveCardIdState] = useState<string | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      let ref = window.localStorage.getItem("stackcard.clientRef");
      if (!ref) {
        ref = makeClientRef();
        window.localStorage.setItem("stackcard.clientRef", ref);
      }
      try {
        document.cookie = serializeClientRefCookie(ref);
      } catch {
        // Cookies can be unavailable in private contexts; client state still works.
      }
      setClientRef(ref);

      const urlCard = params.get("card")?.trim();
      const storedCard = window.localStorage.getItem("stackcard.activeCardId");
      if (urlCard) {
        setActiveCardIdState(urlCard);
        window.localStorage.setItem("stackcard.activeCardId", urlCard);
      } else if (storedCard) {
        setActiveCardIdState(storedCard);
      }
    } catch {
      setClientRef((previous) => previous || makeClientRef());
    } finally {
      setReady(true);
    }
  }, []);

  const setActiveCardId = useCallback((cardId: string | null) => {
    setActiveCardIdState(cardId);
    try {
      if (cardId) {
        window.localStorage.setItem("stackcard.activeCardId", cardId);
      } else {
        window.localStorage.removeItem("stackcard.activeCardId");
      }
    } catch {
      // Storage can be unavailable in private contexts; state still works in memory.
    }
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      mode: "live",
      apiBase: "/api",
      clientRef,
      activeCardId,
      setActiveCardId,
    }),
    [ready, clientRef, activeCardId, setActiveCardId],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useSession must be used inside SessionProvider");
  }
  return context;
}
