export const usd = (v: number) => (v === 0 ? 'US$0.00' : v < 0.01 ? `US$${v.toFixed(4)}` : `US$${v.toFixed(2)}`)

export const timeAgo = (ts: number) => {
  const s = Math.round((Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(ts).toLocaleDateString()
}
