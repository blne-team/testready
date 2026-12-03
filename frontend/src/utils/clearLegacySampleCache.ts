const banksKey = 'exameow-banks'
const sessionKey = 'exameow-practice-session'
const progressKey = 'exameow-practice-progress'

function isSampleBank(id: unknown) {
  return typeof id === 'string' && id.startsWith('catalog:')
}

export function clearLegacySampleCache() {
  try {
    const banks = JSON.parse(localStorage.getItem(banksKey) ?? 'null')
    if (Array.isArray(banks)) {
      const kept = banks.filter(bank => bank?.source !== 'catalog' || !isSampleBank(bank.id))
      if (kept.length !== banks.length) {
        if (kept.length) localStorage.setItem(banksKey, JSON.stringify(kept))
        else localStorage.removeItem(banksKey)
      }
    }
  } catch {}

  try {
    const session = JSON.parse(localStorage.getItem(sessionKey) ?? 'null')
    if (isSampleBank(session?.bankId)) localStorage.removeItem(sessionKey)
  } catch {}

  try {
    const progress = JSON.parse(localStorage.getItem(progressKey) ?? 'null')
    if (progress && typeof progress === 'object' && !Array.isArray(progress)) {
      const ids = Object.keys(progress)
      const kept = ids.filter(id => !isSampleBank(id))
      if (kept.length === ids.length) return
      if (!kept.length) localStorage.removeItem(progressKey)
      else localStorage.setItem(progressKey, JSON.stringify(Object.fromEntries(kept.map(id => [id, progress[id]]))))
    }
  } catch {}
}
