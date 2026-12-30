import { createContext, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { api } from './api';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export const homeFor = (role) =>
  ({ patient: '/dashboard', doctor: '/doctor-dashboard', pharmacy: '/pharmacy-dashboard', lab: '/lab-dashboard', admin: '/admin' })[role] || '/';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = still checking

  useEffect(() => {
    api('/auth/me').then((d) => setUser(d.user)).catch(() => setUser(null));
    const out = () => setUser(null);
    window.addEventListener('medicare:signed-out', out);
    return () => window.removeEventListener('medicare:signed-out', out);
  }, []);

  const id = user?.id;
  useEffect(() => {
    if (!id) return;
    const socket = io();
    const relay = (name) => (detail) => window.dispatchEvent(new CustomEvent(`medicare:${name}`, { detail }));
    socket.on('notification', relay('notification'));
    socket.on('message', relay('message'));
    return () => { socket.close(); };
  }, [id]);

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  };

  return <AuthContext.Provider value={{ user, setUser, logout }}>{children}</AuthContext.Provider>;
}
