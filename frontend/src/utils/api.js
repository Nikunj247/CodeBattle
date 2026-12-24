import axios from 'axios';

export const baseURL = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/$/, '');
const api = axios.create({ baseURL, timeout: 15000 });

export function readUser() {
  try {
    const user = JSON.parse(localStorage.getItem('user'));
    if (user?._id && typeof user.username === 'string' && typeof user.token === 'string') return user;
  } catch {
    /* Treat unreadable storage as signed out. */
  }
  return null;
}

export function signOut() {
  localStorage.removeItem('user');
  localStorage.removeItem('token');
  window.location.replace('/auth');
}

api.interceptors.request.use((config) => {
  const user = readUser();
  if (user && !config.url.startsWith('/auth/')) config.headers.Authorization = 'Bearer ' + user.token;
  return config;
});
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const token = readUser()?.token;
    if (error.response?.status === 401 && token && error.config?.headers.Authorization === 'Bearer ' + token)
      signOut();
    return Promise.reject(error);
  },
);
export default api;
