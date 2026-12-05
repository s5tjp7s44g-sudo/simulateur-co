import './style.css';
import { App } from './app/App';

const root = document.getElementById('app') as HTMLElement;
const app = new App(root);
(window as unknown as { simDebug: unknown }).simDebug = app.debug;
const caseId = new URLSearchParams(location.search).get('cas') ?? 'procedural';
void app.start(`${import.meta.env.BASE_URL}cases/${encodeURIComponent(caseId)}`);
