export const DEFAULT_BACKEND_URL = (
  process.env.EXPO_PUBLIC_API_URL?.trim() || 'http://127.0.0.1:8000'
).replace(/\/+$/, '');
