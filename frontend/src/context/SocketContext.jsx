import { useEffect, useMemo } from 'react';
import { io } from 'socket.io-client';
import { useAuth, SocketContext } from './contexts';
import { baseURL, signOut } from '../utils/api';

export function SocketProvider({ children }) {
  const token = useAuth().user?.token;
  const socket = useMemo(
    () =>
      token
        ? io(new URL(baseURL, location.origin).origin, {
            auth: { token },
            autoConnect: false,
            forceNew: true,
            reconnectionAttempts: 5,
          })
        : null,
    [token],
  );

  useEffect(() => {
    if (!socket) return;
    const onError = (error) => {
      if (error.message === 'Session expired') signOut();
    };
    socket.on('connect_error', onError);
    socket.on('session_expired', signOut);
    socket.connect();
    return () => {
      socket.off('connect_error', onError);
      socket.off('session_expired', signOut);
      socket.disconnect();
    };
  }, [socket]);
  return <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>;
}
