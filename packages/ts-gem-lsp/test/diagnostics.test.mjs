import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(pkgDir, 'dist/cli.js');
const pkgNodeModules = path.join(pkgDir, 'node_modules');

async function runCheck(cwd, args = []) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cliPath, 'check', ...args], {
      cwd,
      timeout: 60_000,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: err.code ?? 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

describe('ts-gem-lsp diagnostics & CLI', () => {
  let workdir;

  before(() => {
    workdir = mkdtempSync(path.join(tmpdir(), 'ts-gem-lsp-test-'));
    symlinkSync(pkgNodeModules, path.join(workdir, 'node_modules'), 'dir');
    mkdirSync(path.join(workdir, 'src'), { recursive: true });
    mkdirSync(path.join(workdir, 'ignored'), { recursive: true });

    writeFileSync(
      path.join(workdir, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            strictPropertyInitialization: false,
            noEmit: true,
          },
          exclude: ['ignored'],
        },
        null,
        2,
      ),
    );

    writeFileSync(
      path.join(workdir, 'src/valid.ts'),
      `import { customElement, emitter, type Emitter, GemElement, html, property, raw, template } from '@mantou/gem';

@customElement('x-card')
export class XCardElement extends GemElement {
  @property count = 0;
  @emitter change: Emitter<number>;
}

@customElement('x-valid')
export class XValidElement extends GemElement {
  #label = 'ok';
  #onClick = (_e: MouseEvent) => {};
  #onInput = (_e: InputEvent) => {};
  #onChange = (_e: CustomEvent<number>) => {};

  @template()
  #render = () => {
    const width = 24;
    const cls = 'box';
    return html\`
      <div v-if=\${this.#label} @click=\${this.#onClick}>
        <input @input=\${this.#onInput} />
        <x-card .count=\${1} @change=\${this.#onChange}></x-card>
        <svg viewBox="0 0 24 24">
          <rect width=\${width} height="12"></rect>
        </svg>
        \${raw\`<span class="\${cls}">ok</span>\`}
      </div>
    \`;
  };
}
`,
    );

    writeFileSync(
      path.join(workdir, 'src/invalid.ts'),
      `import { customElement, GemElement, html, raw, template } from '@mantou/gem';
import './valid';

@customElement('x-invalid')
export class XInvalidElement extends GemElement {
  @template()
  #render = () => {
    const cls = 'box';
    return html\`
      <x-missing></x-missing>
      <x-card .unknownProp=\${1}></x-card>
      <x-card .count=\${'wrong'}></x-card>
      <div v-else></div>
      \${raw\`<span class=\${cls}>unquoted</span>\`}
    \`;
  };
}
`,
    );

    writeFileSync(
      path.join(workdir, 'ignored/excluded.ts'),
      `import { html } from '@mantou/gem';
export const ignoredTemplate = html\`<x-should-be-excluded></x-should-be-excluded>\`;
`,
    );
  });

  after(() => {
    rmSync(workdir, { recursive: true, force: true });
  });

  it('reports zero diagnostics on valid Gem templates (truthy v-if, event subtypes, SVGAnimated, quoted raw)', async () => {
    const res = await runCheck(workdir, ['src/valid.ts']);
    assert.equal(res.code, 0, `expected exit 0, got ${res.code}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
  });

  it('reports unknown tags, unknown props, prop type errors, orphan v-else, and unquoted raw attrs', async () => {
    const res = await runCheck(workdir, ['src/invalid.ts']);
    assert.notEqual(res.code, 0, 'expected non-zero exit code for invalid template');
    assert.match(res.stdout, /\[gem 101\]/, 'expected UnknownTag (gem 101)');
    assert.match(res.stdout, /\[gem 102\]/, 'expected UnknownProp (gem 102)');
    assert.match(res.stdout, /\.count.*\[gem 103\]/, 'expected PropTypeError (gem 103) for .count');
    assert.match(res.stdout, /v-else.*\[gem 104\]/, 'expected PropSyntaxError (gem 104) for orphan v-else');
    assert.match(res.stdout, /class.*\[gem 104\]/, 'expected PropSyntaxError (gem 104) for unquoted raw attribute');
  });

  it('expands directory arguments and respects tsconfig exclude when called with no args', async () => {
    const dirRes = await runCheck(workdir, ['src']);
    assert.notEqual(dirRes.code, 0);
    assert.match(dirRes.stdout, /src\/invalid\.ts/);
    assert.doesNotMatch(dirRes.stdout, /src\/valid\.ts/);

    const defaultRes = await runCheck(workdir);
    assert.notEqual(defaultRes.code, 0);
    assert.match(defaultRes.stdout, /src\/invalid\.ts/);
    assert.doesNotMatch(defaultRes.stdout, /ignored\/excluded\.ts/);
  });
});
