import { defineConfig, type Plugin } from 'vitest/config';

/** @dimforge/rapier3d-compat inlines its 3 MB wasm as a 4.1 MB base64 string (74% of the walk runtime chunk).
 * For the browser build, point its init at the package's own .wasm file instead: Vite emits it as a hashed
 * asset and the browser streams/compiles it, with no base64 decode on the main thread. Tests and the dev
 * server keep the inlined module. Fails the build if the pinned package's init no longer matches. */
function rapierExternalWasm(): Plugin {
  const init = /([A-Za-z_$][\w$]*)\(\{module_or_path:[A-Za-z_$][\w$]*\.toByteArray\("[A-Za-z0-9+/=]+"\)\.buffer\}\)/;
  return {
    name: 'rapier-external-wasm',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!/@dimforge[\\/]rapier3d-compat[\\/]dist[\\/]rapier\.mjs$/.test(id.split('?')[0])) return;
      if (!init.test(code)) this.error('rapier-external-wasm: inlined wasm init not found; check the @dimforge/rapier3d-compat version');
      return { code: code.replace(init, '$1({module_or_path:new URL("./rapier_wasm3d_bg.wasm",import.meta.url)})'), map: null };
    },
  };
}

export default defineConfig({ base: './', plugins: [rapierExternalWasm()], server: { host: '0.0.0.0' }, test: { include: ['tests/**/*.test.ts'], exclude: ['reviews/**', 'node_modules/**', 'dist/**'] }, build: { target: 'es2022' } });
