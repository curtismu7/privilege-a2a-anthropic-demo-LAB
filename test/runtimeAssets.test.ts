import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The existing import URL in dist/main-agent/ui.js resolves to /app/standalone-ui.css,
// and the static /branding URL resolves to /app/web/public/branding in the final image.
test('Docker packages the shared stylesheet and branding at their existing runtime paths', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  assert.match(dockerfile, /^COPY standalone-ui\.css \.\/standalone-ui\.css$/m, 'build stage: the compiled page imports the root stylesheet');
  assert.match(dockerfile, /^COPY --from=build \/app\/standalone-ui\.css \.\/standalone-ui\.css$/m, 'runtime stage: no source-only readFileSync dependency');
  assert.match(dockerfile, /^COPY web \.\/web$/m, 'build stage includes web/public/branding for the following runtime copy');
  assert.match(dockerfile, /^COPY --from=build \/app\/web\/public\/branding \.\/web\/public\/branding$/m, 'runtime stage: /branding is not a 404');
});

test('source and compiled main-agent modules use the same packaged asset locations', () => {
  const ui = readFileSync(new URL('../src/main-agent/ui.ts', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../src/main-agent/index.ts', import.meta.url), 'utf8');
  assert.match(ui, /new URL\('\.\.\/\.\.\/standalone-ui\.css', import\.meta\.url\)/);
  assert.match(index, /new URL\('\.\.\/\.\.\/web\/public\/branding\/', import\.meta\.url\)/);
});
