import React, { createContext, useContext, useState, useEffect } from 'react';
import { User } from '../types/index.js';
import { api } from '../lib/api.js';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (token: string, user: User) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const savedToken = localStorage.getItem('cfecc_token');
    const savedUser = localStorage.getItem('cfecc_user');

    if (savedToken && savedUser) {
      try {
        setToken(savedToken);
        setUser(JSON.parse(savedUser));
      } catch (e) {
        console.error('Failed to parse saved user', e);
      }
    }
    setIsLoading(false);
  }, []);

  const login = (newToken: string, newUser: User) => {
    localStorage.setItem('cfecc_token', newToken);
    localStorage.setItem('cfecc_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
  };

  const logout = () => {
    // Notify server to clear session asynchronously
    api.post('/auth/logout').catch(() => {});
    localStorage.removeItem('cfecc_token');
    localStorage.removeItem('cfecc_user');
    setToken(null);
    setUser(null);
    window.location.href = '/login';
  };

  // Real-time concurrent login heartbeat detection
  useEffect(() => {
    if (!token || !user) return;

    let isMounted = true;
    const checkSession = async () => {
      try {
        await api.get('/auth/session-check');
      } catch (err: any) {
        // If 401 occurs, api response interceptor will handle clearing state & redirecting
        if (err.response?.status === 401 && isMounted) {
          setToken(null);
          setUser(null);
        }
      }
    };

    // Heartbeat check every 15 seconds
    const interval = setInterval(checkSession, 15000);

    // Fast check on window focus when user switches back to this tab/window
    window.addEventListener('focus', checkSession);

    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('focus', checkSession);
    };
  }, [token, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!token && !!user,
        isLoading,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

