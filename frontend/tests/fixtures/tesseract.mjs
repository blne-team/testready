/** A stand-in for tesseract.js: it records how a worker is created and answers recognition with a fixed text. */
export const created = []
export const OEM = { LSTM_ONLY: 1 }
export async function createWorker(langs, oem, options) {
  const worker = { langs, oem, options, terminated: false }
  created.push(worker)
  return {
    recognize: async () => ({ data: { text: 'Recognized text' } }),
    terminate: async () => { worker.terminated = true },
  }
}
