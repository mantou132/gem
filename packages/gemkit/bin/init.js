import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Command } from 'commander';
import { Eta } from 'eta';

const starterDir = fileURLToPath(new URL('../starter', import.meta.url));

const eta = new Eta({ autoEscape: false, autoTrim: false });

/**
 * Initialize parameters, also used for registering CLI options and rendering templates (`it.options`).
 * When adding parameters, access them in the `starter`'s `.eta` template via `it.options.<name>`, ensuring the CLI option name matches the key name here.
 */
export const initOptions = {
  tailwind: {
    flag: '--tailwind',
    description: 'include Tailwind CSS v4',
    default: false,
  },
};

const resolveOptions = (options = {}) =>
  Object.fromEntries(
    Object.entries(initOptions).map(([name, { default: defaultValue }]) => [name, options[name] ?? defaultValue]),
  );

/**
 * Initialize project with `starter` template. If directory does not exist or is empty, remove the extension from the `.eta` file after rendering (npm publish will ignore `.gitignore`).
 * Render results that produce empty `.eta` files are skipped, used for generating optional files based on initialization parameters.
 */
export function init(dir = '.', options = {}) {
  const targetDir = path.resolve(dir);

  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length) {
    console.error(`Directory ${targetDir} is not empty`);
    process.exit(1);
  }

  // Update the template and gemkit together with the current version of gemkit and its dependencies, including gem and Rsbuild.
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const data = {
    name: path.basename(targetDir),
    version: pkg.version,
    deps: { ...pkg.dependencies, ...pkg.peerDependencies },
    options: resolveOptions(options),
  };

  fs.cpSync(starterDir, targetDir, {
    recursive: true,
    filter: (src, dest) => {
      if (!src.endsWith('.eta')) return true;
      const content = eta.renderString(fs.readFileSync(src, 'utf8'), data);
      if (content.trim()) fs.writeFileSync(dest.slice(0, -'.eta'.length), content);
      return false;
    },
  });

  // Claude Code reads `CLAUDE.md`, other Agents read `AGENTS.md` (npm publish ignores soft links, so created here)
  // When Windows lacks permission to create symbolic links, write a file that imports `AGENTS.md`.
  const claudeFile = path.join(targetDir, 'CLAUDE.md');
  try {
    fs.symlinkSync('AGENTS.md', claudeFile);
  } catch {
    fs.writeFileSync(claudeFile, '@AGENTS.md\n');
  }

  // For example `pnpm/10.33.2 npm/? node/v22.13.1 darwin arm64`
  const pm = process.env.npm_config_user_agent?.split('/')[0] || 'npm';
  const relDir = path.relative(process.cwd(), targetDir);

  console.log(`
Created ${data.name}, next:

${relDir ? `  cd ${relDir}\n` : ''}  ${pm} install
  ${pm} run dev
`);
}

export function configureInitCommand(command) {
  command
    .description('create an app in the directory, it must be empty or not exist')
    .argument('[dir]', 'project directory', '.');
  for (const { flag, description } of Object.values(initOptions)) {
    command.option(flag, description);
  }
  return command.action((dir, options) => init(dir, options));
}

export function runInit(argv = process.argv.slice(2), name = 'create-gemkit') {
  configureInitCommand(new Command(name)).parse(argv, { from: 'user' });
}
