export interface Preferences {
  language: 'en-US' | 'en-GB'
  tradeAlerts: boolean
  rewardAlerts: boolean
  haptics: boolean
}

export interface Account {
  id: string
  mode: 'demo' | 'telegram'
  name: string
  username: string | null
  telegramId: string | null
  photoUrl: string | null
  createdAt: number
  expiresAt: number
  preferences: Preferences
  unread: number
  auv: number
}

export interface Notice {
  id: number
  kind: 'trade' | 'reward' | 'auv' | 'system'
  title: string
  body: string
  createdAt: number
  read: boolean
}
export interface Notifications {
  unread: number
  items: Notice[]
}

export interface Lesson {
  id: string
  title: string
  text: string
  question: string
  choices: string[]
  reward: number
  claimed: boolean
}

export interface Credit {
  id: number
  title: string
  amount: number
  createdAt: number
}

export interface Hub {
  balance: number
  lessons: Lesson[]
  history: Credit[]
  deepDive: boolean
  deepDiveCost: number
}

export type InferenceState =
  'disabled' | 'timeout' | 'quota' | 'busy' | 'unavailable' | 'generated' | 'rejected'

export interface Insight {
  symbol: string
  provider: 'wallex' | 'ledger'
  dataTimestamp: number | null
  calculatedAt: number
  timeframe: string
  metrics: { label: string; value: string }[]
  limitations: string[]
}

export interface ChatMessage {
  insight?: Insight
  model?: 'gemma' | 'huggingface'
  explanation?: string
  inference?: InferenceState
  role: 'user' | 'assistant'
  source: 'user' | 'rules' | 'ai' | 'calculated'
  text: string
  createdAt: number
}
export interface Conversation {
  id: string
  title: string
  symbol: string
  messages: ChatMessage[]
}
export interface Intelligence {
  conversations: Conversation[]
  mode: 'rules' | 'ai' | 'calculated'
  gemmaRemaining?: number
  externalAvailable?: boolean
  remaining: number
  dailyLimit: number
  deepDive: boolean
  status: string
}
