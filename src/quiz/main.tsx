import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@ui/tokens.css';
import { ErrorBoundary } from '@ui/ErrorBoundary';
import { QuizApp } from './QuizApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><QuizApp /></ErrorBoundary>
  </StrictMode>,
);
