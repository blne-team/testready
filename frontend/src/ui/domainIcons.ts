import {
  AudioLines, Bot, ChartColumn, ClipboardCheck, Compass, Cpu, DoorOpen, Dumbbell, FileText, Gauge, History, Inbox,
  GraduationCap, House, IdCard, ImageSparkles, Key, KeyRound, Languages, Library, ListChecks, ListX, MessageSquareWarning, Mic, Presentation, Puzzle, ScrollText, Settings2, ShieldCheck, Tags,
  Users, UsersRound,
} from '@lucide/vue'

/**
 * The icon of each domain concept, so a concept looks the same on every page and no two concepts share an icon. Actions
 * keep their own icons: `Sparkles` marks an AI action, `MessageCircleQuestion` asking the tutor about something.
 * Use it as a namespaced component: `<icon.lecture aria-hidden="true" />`.
 */
export const domainIcons = {
  // Learner areas
  home: House,
  exam: GraduationCap,
  explore: Compass,
  myPractice: Dumbbell,
  practiceRecords: ChartColumn,
  // Learning
  lecture: Presentation,
  lectureFeedback: MessageSquareWarning,
  checkpoint: ClipboardCheck,
  mistakeBoard: ListX,
  material: FileText,
  // Content and people
  collection: Library,
  practiceSet: ListChecks,
  accounts: Users,
  group: UsersRound,
  role: ShieldCheck,
  request: Inbox,
  passkey: KeyRound,
  agent: Bot,
  // An organization's settings
  organizationSettings: Settings2,
  languages: Languages,
  joining: DoorOpen,
  subject: Tags,
  limit: Gauge,
  retention: History,
  linkedIdentity: IdCard,
  // AI
  modelProfile: Cpu,
  aiKey: Key,
  instructions: ScrollText,
  speech: AudioLines,
  transcription: Mic,
  imageGeneration: ImageSparkles,
  tutorSkill: Puzzle,
} as const
