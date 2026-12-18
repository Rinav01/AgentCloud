"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  AUTH_CHANGED_EVENT,
  authApi,
  readClientAuthState,
  type ClientAuthState,
  type UserResponse,
} from "@/lib/api/authApi";
import { AUTH_UNAUTHORIZED_EVENT } from "@/lib/api/client";

interface AuthContextValue extends ClientAuthState {
  user: UserResponse | null;
  loading: boolean;
  refreshSession: () => Promise<UserResponse | null>;
}

const AuthContext = createContext<AuthContextValue>({
  authenticated: false,
  isAdmin: false,
  username: null,
  email: null,
  user: null,
  loading: true,
  refreshSession: async () => null,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    const me = await authApi.getMe().catch(() => null);
    setUser(me);
    setLoading(false);
    return me;
  }, []);

  useEffect(() => {
    let active = true;
    authApi
      .getMe()
      .then((me) => {
        if (active) {
          setUser(me);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
          setLoading(false);
        }
      });

    const onAuthChanged = () => {
      if (!active) return;
      const cached = authApi.getCachedUser();
      setUser(cached ? (cached as UserResponse) : null);
    };

    const onUnauthorized = () => {
      if (!active) return;
      authApi.logout({ notifyBackend: false });
      setUser(null);
    };

    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
    return () => {
      active = false;
      window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
      window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
    };
  }, []);

  const derived = user
    ? {
        authenticated: true,
        isAdmin: (user.role || "").toLowerCase() === "admin",
        username: user.username || null,
        email: user.email || null,
      }
    : readClientAuthState();

  return (
    <AuthContext.Provider
      value={{
        ...derived,
        user,
        loading,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
