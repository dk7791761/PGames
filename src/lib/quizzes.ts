// Custom quizzes, kept in this browser. The quiz page writes them; the big
// screen (same site, same browser) reads one by id when it opens a quiz room.
// To use a quiz on another computer, save it as a file there and open it here.
// Nothing is stored on the server.

export interface QuizQuestion {
  q: string;
  answers: [string, string, string, string];
  correct: 0 | 1 | 2 | 3;
}

export interface SavedQuiz {
  id: string;
  title: string;
  questions: QuizQuestion[];
  updated: number;
}

const KEY = 'pg:quizzes';
export const MAX_QUESTIONS = 50;

function read(): SavedQuiz[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.map(normalise).filter((q): q is SavedQuiz => !!q) : [];
  } catch {
    return [];
  }
}

function write(list: SavedQuiz[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

const newId = () => Array.from({ length: 10 }, () => Math.floor(Math.random() * 16).toString(16)).join('');

export function listQuizzes(): SavedQuiz[] {
  return read().sort((a, b) => b.updated - a.updated);
}

export function getQuiz(id: string): SavedQuiz | null {
  return read().find((q) => q.id === id) ?? null;
}

/** Create (no id) or update a quiz. Returns the saved quiz, or null if the
 *  browser's storage is full or blocked. */
export function saveQuiz(quiz: { id?: string; title: string; questions: QuizQuestion[] }): SavedQuiz | null {
  const list = read();
  const saved: SavedQuiz = { id: quiz.id ?? newId(), title: quiz.title, questions: quiz.questions, updated: Date.now() };
  const next = [saved, ...list.filter((q) => q.id !== saved.id)];
  return write(next) ? saved : null;
}

export function deleteQuiz(id: string): void {
  write(read().filter((q) => q.id !== id));
}

/** Check a quiz from storage or a file; null if anything is off. */
export function normalise(raw: unknown): SavedQuiz | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 80) : '';
  if (!title || !Array.isArray(r.questions) || !r.questions.length) return null;
  const questions: QuizQuestion[] = [];
  for (const item of r.questions.slice(0, MAX_QUESTIONS)) {
    if (typeof item !== 'object' || item === null) return null;
    const x = item as Record<string, unknown>;
    const q = typeof x.q === 'string' ? x.q.trim().slice(0, 200) : '';
    const answers = Array.isArray(x.answers) ? x.answers.map((a) => (typeof a === 'string' ? a.trim().slice(0, 80) : '')) : [];
    if (!q || answers.length !== 4 || answers.some((a) => !a)) return null;
    if (x.correct !== 0 && x.correct !== 1 && x.correct !== 2 && x.correct !== 3) return null;
    questions.push({ q, answers: answers as QuizQuestion['answers'], correct: x.correct });
  }
  return {
    id: typeof r.id === 'string' && /^[a-f0-9]{10}$/.test(r.id) ? r.id : newId(),
    title,
    questions,
    updated: typeof r.updated === 'number' ? r.updated : Date.now(),
  };
}

/** A quiz file: plain JSON anyone can open, edit or email. */
export function toFile(quiz: SavedQuiz): Blob {
  const { title, questions } = quiz;
  return new Blob([JSON.stringify({ kind: 'pi-gaming-quiz', version: 1, title, questions }, null, 2)], { type: 'application/json' });
}

/** Read a quiz file. A file opened on another computer gets a fresh id here. */
export function fromFile(text: string): SavedQuiz | null {
  try {
    const parsed = normalise(JSON.parse(text));
    return parsed ? { ...parsed, id: newId(), updated: Date.now() } : null;
  } catch {
    return null;
  }
}
