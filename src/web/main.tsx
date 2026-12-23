import './ui/base.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { client } from './lib/data';
import { broke } from './lib/tell';
import './lib/view';

// Caught by a page that says so (ui/Mishap), it would otherwise be known to nobody but them.
const onCaughtError = (e: unknown) => { console.error(e); broke(e); };
createRoot(document.getElementById('app')!, { onCaughtError }).render(<StrictMode><QueryClientProvider client={client}><MotionConfig reducedMotion="user"><App /></MotionConfig></QueryClientProvider></StrictMode>);
