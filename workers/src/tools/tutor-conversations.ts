import { learningTutor } from '../learning/tutor-kind'
import { practiceTutor } from '../practice/tutor-kind'
import { tutorConversations } from '../tutor/conversations'
import { searchTutor } from './search-tutor'

const conversations = tutorConversations({ search: searchTutor, practice: practiceTutor, learning: learningTutor })

/** The learner's tutor conversations of every kind (Search's, Practice's and a learning's) with their routes. */
export const tutorConversationRoutes = conversations.routes
/** The turns learners shared with the site owner. */
export const tutorReports = conversations.reports
/** SQL over turn `t` of conversation `c`, whatever its kind: its reply as learner ?1 with session ?2 sees it at time ?3, for the account export. */
export const shownTutorReply = conversations.shownReply
