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
import {
  limparSessao,
  lerSessao,
  salvarSessao,
  validarCredenciais,
  type AuthSession,
} from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";

const COFRE_HABILITADO = process.env.NEXT_PUBLIC_COFRE_ENABLED === "true";

interface AuthContextValue {
  session: AuthSession | null;
  ready: boolean;
  login: (email: string, senha: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (COFRE_HABILITADO) {
      try {
        const { data } = getSupabase().auth.onAuthStateChange((_event, atual) => {
          const user = atual?.user;
          setSession(user?.email && user.app_metadata?.financeiro === true
            ? { email: user.email, loggedAt: new Date().toISOString() }
            : null);
          setReady(true);
        });
        return () => data.subscription.unsubscribe();
      } catch {
        queueMicrotask(() => {
          setSession(null);
          setReady(true);
        });
        return;
      }
    }
    queueMicrotask(() => {
      setSession(lerSessao());
      setReady(true);
    });
  }, []);

  const login = useCallback(async (email: string, senha: string) => {
    if (!email.trim() || !senha) {
      return { ok: false as const, error: "Informe e-mail e senha." };
    }
    if (COFRE_HABILITADO) {
      try {
        const { data, error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password: senha });
        if (error || !data.user) return { ok: false as const, error: "E-mail ou senha incorretos." };
        if (data.user.app_metadata?.financeiro !== true) {
          await getSupabase().auth.signOut();
          return { ok: false as const, error: "Esta conta não tem acesso financeiro." };
        }
        return { ok: true as const };
      } catch {
        return { ok: false as const, error: "Não foi possível conectar ao serviço de autenticação." };
      }
    }
    if (!validarCredenciais(email, senha)) {
      return { ok: false as const, error: "E-mail ou senha incorretos." };
    }
    const next = salvarSessao(email);
    setSession(next);
    return { ok: true as const };
  }, []);

  const logout = useCallback(async () => {
    if (COFRE_HABILITADO) {
      const { error } = await getSupabase().auth.signOut();
      if (error) throw error;
    }
    limparSessao();
    setSession(null);
  }, []);

  const value = useMemo(
    () => ({ session, ready, login, logout }),
    [session, ready, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth deve ser usado dentro de AuthProvider");
  }
  return ctx;
}
