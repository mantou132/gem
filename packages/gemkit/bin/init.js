import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Command } from 'commander';
import { Eta } from 'eta';

const starterDir = fileURLToPath(new URL('../starter', import.meta.url));

const eta = new Eta({ autoEscape: false, autoTrim: false });

/**
 * 初始化参数，同时用于注册 CLI 选项和渲染模板（`it.options`）。
 * 新增参数时在 `starter` 的 `.eta` 模板中通过 `it.options.<name>` 使用，CLI 选项名需要和这里的键名一致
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
 * 用 `starter` 模板初始化项目，目录不存在或者为空，`.eta` 文件渲染后去掉扩展名（npm 发布时会忽略 `.gitignore`），
 * 渲染结果为空白的 `.eta` 文件会被跳过，用于按初始化参数生成可选文件
 */
export function init(dir = '.', options = {}) {
  const targetDir = path.resolve(dir);

  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length) {
    console.error(`Directory ${targetDir} is not empty`);
    process.exit(1);
  }

  // 依赖当前版本的 gemkit 和它依赖的 gem、Rsbuild，模板和 gemkit 一起更新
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

  // Claude Code 读取 `CLAUDE.md`，其他 Agent 读取 `AGENTS.md`（npm 发布时会忽略软链接，所以在这里创建）
  // Windows 没有权限创建软链接时，写一个导入 `AGENTS.md` 的文件
  const claudeFile = path.join(targetDir, 'CLAUDE.md');
  try {
    fs.symlinkSync('AGENTS.md', claudeFile);
  } catch {
    fs.writeFileSync(claudeFile, '@AGENTS.md\n');
  }

  // 例如 `pnpm/10.33.2 npm/? node/v22.13.1 darwin arm64`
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
