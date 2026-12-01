export interface Exam {
  slug: string
  name: string
  credential: string
  category: string
}

export interface ExamCatalog {
  exams: Exam[]
}
