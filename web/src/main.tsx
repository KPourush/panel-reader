import { render } from 'preact';
import './lib/linked.ts'; // registers the linked-folder handle provider before any page is read
import { App } from './ui/App.tsx';
import './styles.css';

render(<App />, document.getElementById('app')!);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('service worker not registered', e));
}
