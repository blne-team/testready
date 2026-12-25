import {
  AudioLines, BookMarked, Bot, ChartColumn, ClipboardCheck, ClipboardList, Compass, Cpu, DoorOpen, Dumbbell, FileText, GalleryHorizontalEnd, Gauge, History, Inbox,
  GraduationCap, House, IdCard, ImageSparkles, Key, KeyRound, Languages, LayoutTemplate, Library, ListChecks, ListX, MessageSquareWarning, MessagesSquare, Mic, Presentation, Puzzle, ScrollText, Search, Settings2, ShieldCheck, Tags,
  UserRound, Users, UsersRound, WandSparkles,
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
  generate: WandSparkles,
  search: Search,
  // Learning
  learning: BookMarked,
  lecture: Presentation,
  lectureFeedback: MessageSquareWarning,
  checkpoint: ClipboardCheck,
  checkpointResults: ClipboardList,
  board: LayoutTemplate,
  mistakeBoard: ListX,
  material: FileText,
  document: GalleryHorizontalEnd,
  chats: MessagesSquare,
  // Content and people
  collection: Library,
  practiceSet: ListChecks,
  account: UserRound,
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
