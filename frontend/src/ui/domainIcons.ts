import {
  AudioLines, BookMarked, BookOpen, ChartColumn, ClipboardCheck, ClipboardList, Cpu, Dumbbell, FileText, GalleryHorizontalEnd,
  GraduationCap, House, IdCard, ImageSparkles, Key, KeyRound, LayoutTemplate, Library, ListChecks, ListX, MessageSquareWarning, MessagesSquare, Mic, Presentation, Puzzle, Search, ShieldCheck,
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
  learnings: BookOpen,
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
  passkey: KeyRound,
  linkedIdentity: IdCard,
  // AI
  modelProfile: Cpu,
  aiKey: Key,
  speech: AudioLines,
  transcription: Mic,
  imageGeneration: ImageSparkles,
  tutorSkill: Puzzle,
} as const
