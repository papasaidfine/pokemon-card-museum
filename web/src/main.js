import '@fontsource/barlow-semi-condensed/latin-700.css';
import '@fontsource/barlow-semi-condensed/latin-800.css';
import '@fontsource/barlow-semi-condensed/latin-800-italic.css';
import '@fontsource/pt-sans/latin-400.css';
import '@fontsource/pt-sans/latin-700.css';
import './generated/engine-swsh.css';
import './generated/engine-sv.css';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { loadSession } from './lib/session.js';
import Login from './views/Login.svelte';

// Nothing of the museum is loaded, or even asked for, before someone has signed in.
const { user } = await loadSession();
mount(user ? App : Login, { target: document.getElementById('app') });
