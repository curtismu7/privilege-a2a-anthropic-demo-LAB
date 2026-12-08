import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

import { AWS_TAB_SCRIPT } from '../src/main-agent/awsTab.js';
import { BEDROCK_DATA_SCRIPT, BEDROCK_TAB_SCRIPT } from '../src/main-agent/bedrockTab.js';
import { REEL_SCRIPT } from '../src/main-agent/reelUi.js';
import { renderPage } from '../src/main-agent/ui.js';

const IDs = ['reel-review', 'aws-reel', 'bedrock-reel'];
const scriptStart = "const messages=document.getElementById('messages')";

for (let i = 0; i < IDs.length; i++) {
  test(`Start over closes the open ${IDs[i]} evidence dialog`, async () => {
    const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
    dom.window.eval(REEL_SCRIPT);
    const reel = (dom.window as any).Reel.attach(dom.window.document.getElementById(IDs[i]));
    reel.add({ kind: 'delegate', from: 'main', to: 'analyst', text: 'Previous evidence', request: 'POST previous-run', response: 'Previous response' });
    (dom.window.document.querySelector(`#${IDs[i]} button.reel__frame`) as HTMLButtonElement).click();
    assert.equal(dom.window.document.querySelector('.reel-backdrop')!.hidden, false);
    const source = i === 0 ? renderPage() : '';
    const begin = i === 0 ? source.indexOf(scriptStart) : 0;
    const end = i === 0 ? source.indexOf('</script>', begin) : undefined;
    const script = i === 0 ? source.slice(begin, end) : (i === 1 ? AWS_TAB_SCRIPT : `${BEDROCK_DATA_SCRIPT}\n${BEDROCK_TAB_SCRIPT}`);
    dom.window.fetch = async url => new Response(JSON.stringify({ awsAgent: { simulated: true } }));
    dom.window.matchMedia = () => ({ matches: false }) as MediaQueryList;
    dom.window.eval(script);
    await new Promise(resolve => setTimeout(resolve, 10));
    dom.window.dispatchEvent(new dom.window.CustomEvent('paad:reset'));
    assert.equal(dom.window.document.querySelector('.reel-backdrop')!.hidden, true);
    dom.window.close();
  });
}
