export function buildServerConnectUrl(origin: string): string {
  return `botroom://connect?server=${encodeURIComponent(origin.replace(/\/+$/, ''))}`;
}
