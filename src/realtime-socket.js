import { io } from 'socket.io-client';

export function getRealtimeSocketTransportOptions(isProduction) {
  return isProduction
    ? { transports: ['websocket'] }
    : { transports: ['websocket', 'polling'], tryAllTransports: true };
}

export function createRealtimeSocket() {
  const isProduction = import.meta.env.PROD;
  const socketUrl = import.meta.env.VITE_SOCKET_URL
    || import.meta.env.VITE_API_BASE_URL
    || (import.meta.env.DEV ? window.location.origin : '');
  const socketPath = import.meta.env.VITE_SOCKET_PATH
    || (isProduction && !import.meta.env.VITE_SOCKET_URL
      ? '/api/socket'
      : '/socket.io');
  return io(socketUrl, {
    path: socketPath,
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5000,
    timeout: 10000,
    ...getRealtimeSocketTransportOptions(isProduction)
  });
}
