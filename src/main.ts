import './style.css';
import { App } from './app/App';

import ui from '../content/ui.json';

const root = document.getElementById('app') as HTMLElement;
let app: App;
try {
  app = new App(root);
} catch (err) {
  // Without WebGL (too many 3D pages open, or none on this device) nothing can run: say so.
  const p = document.createElement('p');
  p.className = 'fatal';
  p.setAttribute('role', 'alert');
  p.textContent = `${ui.webglError} ${(err as Error).message}`;
  root.replaceChildren(p);
  throw err;
}
(window as unknown as { simDebug: unknown }).simDebug = app.debug;
// ?cas=atlas: the scanned mandible (approach B, trial); VITE_CASE sets the default of a build.
const caseId =
  new URLSearchParams(location.search).get('cas') ??
  (import.meta.env.VITE_CASE as string | undefined) ??
  'procedural';
// Standalone build (VITE_CASE_IN_BROWSER=1): the procedural cases are generated in the browser
// instead of loading cases/<id>/volume.bin (for hosts that cannot serve binary files).
const inBrowser =
  import.meta.env.VITE_CASE_IN_BROWSER === '1' && (caseId === 'procedural' || caseId === 'atlas');
void app.start(
  inBrowser
    ? async () => {
        const [{ generateProceduralCase }, params] = await Promise.all([
          import('./anatomy/procedural/generateCase'),
          import('../content/case-procedural.json'),
        ]);
        const p = structuredClone(params.default) as unknown as Parameters<
          typeof generateProceduralCase
        >[0];
        (p.mandible as Record<string, { value: unknown }>).model = {
          value: caseId === 'atlas' ? 'atlas' : 'procedural',
        };
        const g = generateProceduralCase(p);
        return { info: g.info, volume: g.volume };
      }
    : `${import.meta.env.BASE_URL}cases/${encodeURIComponent(caseId)}`,
);
