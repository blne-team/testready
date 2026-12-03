import type { TokenParameter } from './types'

export const nvidiaAiEndpoint = 'https://integrate.api.nvidia.com/v1'
export const hostedAiEndpointPresets = {
  'https://api.openai.com/v1': { name: 'OpenAI', tokenParameter: 'max_completion_tokens' },
  [nvidiaAiEndpoint]: { name: 'NVIDIA NIM', tokenParameter: 'max_tokens' },
  'https://generativelanguage.googleapis.com/v1beta/openai': { name: 'Google Gemini', tokenParameter: 'max_tokens' },
  'https://api.deepseek.com': { name: 'DeepSeek', tokenParameter: 'max_tokens' },
  'https://openrouter.ai/api/v1': { name: 'OpenRouter', tokenParameter: 'max_tokens' },
} as const satisfies Record<string, { name: string; tokenParameter: TokenParameter }>
