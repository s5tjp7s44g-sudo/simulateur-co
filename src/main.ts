import './style.css';
import { App } from './app/App';

const root = document.getElementById('app') as HTMLElement;
const app = new App(root);
(window as unknown as { simDebug: unknown }).simDebug = app.debug;
const caseId = new URLSearchParams(location.search).get('cas') ?? 'procedural';
// Standalone build (VITE_CASE_IN_BROWSER=1): the procedural case is generated in the browser
// instead of loading cases/procedural/volume.bin (for hosts that cannot serve binary files).
const inBrowser = import.meta.env.VITE_CASE_IN_BROWSER === '1' && caseId === 'procedural';
void app.start(
  inBrowser
    ? async () => {
        const [{ generateProceduralCase }, params] = await Promise.all([
          import('./anatomy/procedural/generateCase'),
          import('../content/case-procedural.json'),
        ]);
        const g = generateProceduralCase(
          params.default as unknown as Parameters<typeof generateProceduralCase>[0],
        );
        return { info: g.info, volume: g.volume };
      }
    : `${import.meta.env.BASE_URL}cases/${encodeURIComponent(caseId)}`,
);
