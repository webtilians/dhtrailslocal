// DH Trails — the help page: how to start, and what each word means (the same words all over the web).
import {$, say, startShell} from './app-shell.mjs';

startShell('ayuda').catch(err => say($('status'), 'Error: ' + err.message, 'error'));
