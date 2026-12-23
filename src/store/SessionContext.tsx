import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { ApiError, UserSchema, configureSession, normalizeBackend, workspaceRequest, type WorkspaceUser } from '../services/workspaceApi';
import { DEFAULT_BACKEND_URL } from '../lib/backendUrl';

const SESSION_KEY = 'inspectai.auth.v1';
const BACKEND_KEY = '@inspectai:workspace-backend';
interface SavedSession { base: string; token: string; user: WorkspaceUser }
interface SessionValue {
  base: string; user: WorkspaceUser | null; loading: boolean;
  login: (base: string, email: string, password: string, setup?: { name: string; setupKey: string }) => Promise<void>;
  logout: () => Promise<void>;
}
const SessionContext = createContext<SessionValue | null>(null);
async function readSession() {
  if (Platform.OS === 'web') return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(SESSION_KEY);
  return SecureStore.getItemAsync(SESSION_KEY);
}
async function persistSession(value: SavedSession | null) {
  if (Platform.OS === 'web') {
    if (typeof sessionStorage !== 'undefined') {
      if (value) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value)); else sessionStorage.removeItem(SESSION_KEY);
    }
  } else if (value) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(value));
  else await SecureStore.deleteItemAsync(SESSION_KEY);
}
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [base, setBase] = useState(DEFAULT_BACKEND_URL);
  const [user, setUser] = useState<WorkspaceUser | null>(null);
  const [loading, setLoading] = useState(true);
  const expire = useCallback(() => { configureSession(null); setUser(null); void persistSession(null).catch(() => {}); }, []);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const preferred = await AsyncStorage.getItem(BACKEND_KEY);
        if (current && preferred) setBase(normalizeBackend(preferred));
        const raw = await readSession();
        if (!raw || !current) return;
        const value = JSON.parse(raw) as SavedSession;
        const savedUser = UserSchema.parse(value.user);
        const savedBase = normalizeBackend(value.base);
        if (typeof value.token !== 'string' || !value.token) return;
        configureSession({ base: savedBase, token: value.token }, expire);
        try {
          const me = await workspaceRequest<{ user: unknown }>(savedBase, '/auth/me');
          if (current) { setBase(savedBase); setUser(UserSchema.parse(me.user)); }
        } catch (error) {
          // A cached session may open its own offline drafts; server permissions are rechecked on every request.
          if (error instanceof ApiError && error.status === 401) expire();
          else if (current) { setBase(savedBase); setUser(savedUser); }
        }
      } catch { if (current) expire(); }
      finally { if (current) setLoading(false); }
    })();
    return () => { current = false; };
  }, [expire]);
  const login = useCallback(async (url: string, email: string, password: string, setup?: { name: string; setupKey: string }) => {
    const target = normalizeBackend(url);
    configureSession(null);
    const result = await workspaceRequest<{ token: string; user: unknown }>(target, setup ? '/auth/setup' : '/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password, ...setup }),
    });
    const nextUser = UserSchema.parse(result.user);
    await AsyncStorage.removeItem('@inspectai:push-active:' + target + ':' + nextUser.id);
    await persistSession({ base: target, token: result.token, user: nextUser });
    await AsyncStorage.setItem(BACKEND_KEY, target);
    configureSession({ base: target, token: result.token }, expire);
    setBase(target); setUser(nextUser);
  }, [expire]);
  const logout = useCallback(async () => {
    try { await workspaceRequest(base, '/auth/logout', { method: 'POST' }); }
    finally { expire(); }
  }, [base, expire]);
  return <SessionContext.Provider value={{ base, user, loading, login, logout }}>{children}</SessionContext.Provider>;
}
export function useSession() { return useContext(SessionContext); }
