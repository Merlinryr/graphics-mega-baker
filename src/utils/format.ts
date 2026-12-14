export function bytes(n?: number | null) {
  if (n == null) return '–'
  const i = n ? Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4) : 0
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`
}
