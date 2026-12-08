// The quiz page: write a quiz (or paste one in), save it, and play it on this
// screen. Quizzes are kept in this browser -- nothing is stored online. To use
// one on another computer, save it as a file and open the file there.

import { useRef, useState } from 'react';
import {
  MAX_QUESTIONS, deleteQuiz, fromFile, listQuizzes, saveQuiz, toFile,
  type QuizQuestion as Question, type SavedQuiz,
} from '../lib/quizzes';
import './quiz.css';

const LETTERS = ['A', 'B', 'C', 'D'] as const;

const blank = (): Question => ({ q: '', answers: ['', '', '', ''], correct: 0 });

const fileName = (title: string) => `${title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'quiz'}.quiz.json`;

/** "Question | A | B | C | D | B" per line; the last field is the right answer's letter. */
function parsePasted(text: string): { questions: Question[]; skipped: number } {
  const questions: Question[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split(/\s*[|\t]\s*/).map((p) => p.trim());
    const letter = (parts[5] ?? '').toUpperCase();
    const correct = LETTERS.indexOf(letter as (typeof LETTERS)[number]);
    if (parts.length < 6 || parts.slice(0, 5).some((p) => !p) || correct < 0) { skipped++; continue; }
    questions.push({ q: parts[0]!, answers: [parts[1]!, parts[2]!, parts[3]!, parts[4]!], correct: correct as Question['correct'] });
  }
  return { questions, skipped };
}

const complete = (q: Question) => q.q.trim() && q.answers.every((a) => a.trim());

export function QuizApp() {
  const [mine, setMine] = useState<SavedQuiz[]>(() => listQuizzes());
  const [editing, setEditing] = useState<SavedQuiz | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState<Question[]>([blank()]);
  const [paste, setPaste] = useState('');
  const [status, setStatus] = useState('');

  const startNew = () => {
    setEditing(null);
    setTitle('');
    setQuestions([blank()]);
    setStatus('');
  };

  const open = (m: SavedQuiz) => {
    setEditing(m);
    setTitle(m.title);
    setQuestions(m.questions.map((q) => ({ ...q, answers: [...q.answers] as Question['answers'] })));
    setStatus('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const save = (): SavedQuiz | null => {
    const ready = questions.filter(complete);
    if (!title.trim()) { setStatus('Give the quiz a name first.'); return null; }
    if (!ready.length) { setStatus('Add at least one question with all four answers filled in.'); return null; }
    const saved = saveQuiz({ id: editing?.id, title: title.trim().slice(0, 80), questions: ready });
    if (!saved) { setStatus("Couldn't save: this browser's storage is full or turned off."); return null; }
    setMine(listQuizzes());
    setEditing(saved);
    setQuestions(ready);
    const dropped = questions.length - ready.length;
    setStatus(`Saved ${ready.length} question${ready.length === 1 ? '' : 's'}.${dropped ? ` ${dropped} unfinished one${dropped === 1 ? ' was' : 's were'} left out.` : ''}`);
    return saved;
  };

  const play = () => {
    const saved = save();
    if (saved) location.href = `/#quiz=${saved.id}`;
  };

  const download = (m: SavedQuiz) => {
    const url = URL.createObjectURL(toFile(m));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(m.title);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openFile = async (file: File) => {
    const parsed = fromFile(await file.text());
    if (!parsed) { setStatus("That file isn't a PI-GAMING quiz."); return; }
    const saved = saveQuiz(parsed);
    if (!saved) { setStatus("Couldn't save: this browser's storage is full or turned off."); return; }
    setMine(listQuizzes());
    open(saved);
    setStatus(`Opened "${saved.title}" with ${saved.questions.length} question${saved.questions.length === 1 ? '' : 's'}.`);
  };

  const remove = (m: SavedQuiz) => {
    if (!confirm(`Delete "${m.title}"? This can't be undone.`)) return;
    deleteQuiz(m.id);
    setMine(listQuizzes());
    if (editing?.id === m.id) startNew();
  };

  const update = (i: number, patch: Partial<Question>) =>
    setQuestions((list) => list.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  const addPasted = () => {
    const { questions: found, skipped } = parsePasted(paste);
    if (!found.length) { setStatus('No questions found. Use one line each: Question | A | B | C | D | right letter.'); return; }
    setQuestions((list) => [...list.filter((q) => q.q.trim() || q.answers.some((a) => a.trim())), ...found].slice(0, MAX_QUESTIONS));
    setPaste('');
    setStatus(`Added ${found.length} question${found.length === 1 ? '' : 's'}.${skipped ? ` ${skipped} line${skipped === 1 ? ' was' : 's were'} skipped.` : ''}`);
  };

  return (
    <div className="qz">
      <header className="qz-top">
        <a className="qz-brand" href="/#top">
          <img src="/brand/pi-square-knockout.png" alt="Pi Square Technologies" />
          <span>PI-<b>GAMING</b></span>
        </a>
        <a className="qz-back" href="/#event">← Back to the site</a>
      </header>

      <main className="qz-main">
        <section className="qz-intro">
          <h1>{editing ? 'Edit your quiz' : 'Make a quiz'}</h1>
          <p>
            Write your own questions for an onboarding session, a product launch or a team
            celebration. Everyone answers on their phone and the fastest right answers score
            the most. You get 12 seconds a question.
          </p>
        </section>

        <section className="qz-editor">
          <label className="qz-field">
            <span>Quiz name</span>
            <input value={title} maxLength={80} placeholder="New joiners quiz, March" onChange={(e) => setTitle(e.target.value)} />
          </label>

          <ol className="qz-questions">
            {questions.map((q, i) => (
              <li key={i} className="qz-question">
                <div className="qz-q-head">
                  <span>Question {i + 1}</span>
                  <div>
                    <button disabled={i === 0} onClick={() => setQuestions((l) => swap(l, i, i - 1))} aria-label="Move up">↑</button>
                    <button disabled={i === questions.length - 1} onClick={() => setQuestions((l) => swap(l, i, i + 1))} aria-label="Move down">↓</button>
                    <button onClick={() => setQuestions((l) => (l.length > 1 ? l.filter((_, j) => j !== i) : [blank()]))}>Remove</button>
                  </div>
                </div>
                <input
                  className="qz-q"
                  value={q.q}
                  maxLength={200}
                  placeholder="What year did we open our first office?"
                  onChange={(e) => update(i, { q: e.target.value })}
                />
                <div className="qz-answers">
                  {q.answers.map((a, k) => (
                    <label key={k} className={q.correct === k ? 'qz-answer is-right' : 'qz-answer'}>
                      <input
                        type="radio"
                        name={`right-${i}`}
                        checked={q.correct === k}
                        onChange={() => update(i, { correct: k as Question['correct'] })}
                        aria-label={`Answer ${LETTERS[k]} is right`}
                      />
                      <span className="qz-letter">{LETTERS[k]}</span>
                      <input
                        value={a}
                        maxLength={80}
                        placeholder={`Answer ${LETTERS[k]}`}
                        onChange={(e) => {
                          const answers = [...q.answers] as Question['answers'];
                          answers[k] = e.target.value;
                          update(i, { answers });
                        }}
                      />
                    </label>
                  ))}
                </div>
                <small className="qz-hint">Tick the circle next to the right answer.</small>
              </li>
            ))}
          </ol>

          <button
            className="qz-add"
            disabled={questions.length >= MAX_QUESTIONS}
            onClick={() => setQuestions((l) => [...l, blank()])}
          >
            + Add a question
          </button>

          <details className="qz-paste">
            <summary>Paste a list instead</summary>
            <p>
              One question per line, with the parts separated by <code>|</code> and the right
              answer's letter at the end. Copying rows from a spreadsheet works too.
            </p>
            <textarea
              rows={5}
              value={paste}
              placeholder={'Who founded the company? | Ana | Ravi | Mei | Tom | B'}
              onChange={(e) => setPaste(e.target.value)}
            />
            <button className="qz-secondary" onClick={addPasted} disabled={!paste.trim()}>Add these questions</button>
          </details>

          <div className="qz-actions">
            <button className="qz-primary" onClick={play}>Save and play on this screen</button>
            <button className="qz-secondary" onClick={() => void save()}>Save</button>
            {editing && <button className="qz-link" onClick={() => download(editing)}>Save as a file</button>}
            {editing && <button className="qz-link" onClick={startNew}>Start a new quiz</button>}
          </div>
          {status && <p className="qz-status" role="status">{status}</p>}
        </section>

        <section className="qz-mine">
          <div className="qz-mine-head">
            <h2>Your quizzes</h2>
            <button className="qz-secondary" onClick={() => fileInput.current?.click()}>Open a quiz file</button>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void openFile(f); e.target.value = ''; }}
            />
          </div>
          {mine.length === 0 ? (
            <p>None yet. Saved quizzes show up here so you can play, change or share them later.</p>
          ) : (
            <ul>
              {mine.map((m) => (
                <li key={m.id}>
                  <span className="qz-mine-title">{m.title}</span>
                  <span className="qz-mine-count">{m.questions.length} q</span>
                  <a className="qz-link" href={`/#quiz=${m.id}`}>Play</a>
                  <button className="qz-link" onClick={() => open(m)}>Edit</button>
                  <button className="qz-link" onClick={() => download(m)}>Save as file</button>
                  <button className="qz-link is-danger" onClick={() => remove(m)}>Delete</button>
                </li>
              ))}
            </ul>
          )}
          <p className="qz-small">
            Quizzes are kept in this browser, not online. To play one on another computer, save it
            as a file, send it over, and open it there with “Open a quiz file”.
          </p>
        </section>
      </main>
    </div>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const out = [...list];
  [out[a], out[b]] = [out[b]!, out[a]!];
  return out;
}
