import type { TtsAccent } from '@shared/types'

export function speakEnglish(text: string, accent: TtsAccent = 'en-US'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return
  }
  const synth = window.speechSynthesis
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
    return
  }

  synth.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = accent

  const voices = synth.getVoices?.() ?? []
  const matchedVoice =
    voices.find((v) => v.lang.toLowerCase() === accent.toLowerCase()) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en'))
  if (matchedVoice) {
    utterance.voice = matchedVoice
  }

  synth.speak(utterance)
}
