// Тривалість для людини: «1,9 с», а не «1900 мс».
export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} с`;
}
