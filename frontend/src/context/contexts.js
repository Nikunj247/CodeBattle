import { createContext, useContext } from 'react';

export const AuthContext = createContext(null);
export const SocketContext = createContext(null);
export const QueueContext = createContext(null);
export const useAuth = () => useContext(AuthContext);
export const useSocket = () => useContext(SocketContext);
export const useQueue = () => useContext(QueueContext);
