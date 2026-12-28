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

type SessionContextValue = {
  ready: boolean;
  mode: VibedMode;
  setMode: (mode: VibedMode) => void;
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
  const [mode, setModeState] = useState<VibedMode>("sandbox");
  const [clientRef, setClientRef] = useState("");
  const [activeCardId, setActiveCardIdState] = useState<string | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlMode = params.get("mode");
      const storedMode = window.localStorage.getItem("stackcard.mode");
      const nextMode: VibedMode =
        urlMode === "live" || urlMode === "sandbox"
          ? urlMode
          : storedMode === "live"
            ? "live"
            : "sandbox";
      setModeState(nextMode);

      let ref = window.localStorage.getItem("stackcard.clientRef");
      if (!ref) {
        ref = makeClientRef();
        window.localStorage.setItem("stackcard.clientRef", ref);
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

  const setMode = useCallback((next: VibedMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem("stackcard.mode", next);
    } catch {
      // Storage can be unavailable in private contexts; mode still works in memory.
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
      // Ignore storage failures.
    }
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      mode,
      setMode,
      apiBase: mode === "sandbox" ? "/api/sandbox" : "/api",
      clientRef,
      activeCardId,
      setActiveCardId,
    }),
    [ready, mode, setMode, clientRef, activeCardId, setActiveCardId],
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
