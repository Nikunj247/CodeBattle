import { useEffect, useState } from 'react';
import { AuthContext } from './contexts';
import { readUser } from '../utils/api';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readUser);
  useEffect(() => {
    const refresh = (event) => {
      if (event.key === 'user' && user?.token !== readUser()?.token) window.location.replace('/');
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [user?.token]);

  const login = (data) => {
    localStorage.removeItem('token');
    localStorage.setItem('user', JSON.stringify(data));
    setUser(data);
  };
  const updateUserElo = (eloRating) => {
    if (user && user.eloRating !== eloRating) login({ ...user, eloRating });
  };
  const logout = () => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
    setUser(null);
    window.location.replace('/');
  };
  return (
    <AuthContext.Provider value={{ user, login, logout, updateUserElo }}>{children}</AuthContext.Provider>
  );
}
