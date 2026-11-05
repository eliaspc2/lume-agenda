import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export async function listCodexModels(currentModel = null) {
  const models = new Map();
  try {
    const cache = JSON.parse(await readFile(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json'), 'utf8'));
    for (const model of cache.models ?? []) {
      if (model.visibility !== 'list' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(model.slug ?? '')) continue;
      const reasoningLevels = (model.supported_reasoning_levels ?? [])
        .map((level) => level.effort)
        .filter((level) => /^(none|minimal|low|medium|high|xhigh|max|ultra)$/u.test(level));
      models.set(model.slug, { id: model.slug, name: model.display_name || model.slug,
        reasoningLevels, defaultReasoning: model.default_reasoning_level ?? null });
    }
  } catch { /* The current configured model remains usable without a local catalog. */ }
  if (currentModel && !models.has(currentModel)) models.set(currentModel, { id: currentModel, name: currentModel });
  return [...models.values()];
}

export class CodexLlm {
  constructor({ rootPath, settings = {}, logger = console }) {
    this.rootPath = rootPath;
    this.logger = logger;
    this.enabled = settings.enabled === true;
    this.codexPath = settings.codexPath ?? '/usr/local/bin/codex';
    this.model = settings.model?.trim() || null;
    this.reasoningEffort = settings.reasoningEffort ?? null;
    this.timeoutMs = settings.timeoutMs ?? 60_000;
    this.sandbox = settings.sandbox ?? 'read-only';
  }

  async generate(prompt) {
    if (!this.enabled) {
      return null;
    }

    const tmp = await mkdtemp(join(tmpdir(), 'lume-codex-'));
    const outputPath = join(tmp, `${randomUUID()}.txt`);
    const args = [
      'exec',
      '--skip-git-repo-check',
      '--ephemeral',
      '--sandbox',
      this.sandbox,
      '--color',
      'never',
      '--output-last-message',
      outputPath,
      '-C',
      this.rootPath,
      '-',
    ];
    if (this.model) {
      args.splice(1, 0, '--model', this.model);
    }
    if (this.reasoningEffort) {
      args.splice(1, 0, '-c', `model_reasoning_effort=${JSON.stringify(this.reasoningEffort)}`);
    }

    try {
      const output = await runProcess(this.codexPath, args, {
        cwd: this.rootPath,
        timeout: this.timeoutMs,
        input: prompt,
        env: {
          ...process.env,
          NO_COLOR: '1',
        },
      });
      const answer = (await readOptionalFile(outputPath) ?? output.stdout).trim();
      return answer || null;
    } catch (error) {
      this.logger.error?.('[llm] codex failed', {
        message: error.message,
        code: error.code,
        signal: error.signal,
      });
      return null;
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
}

function runProcess(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Codex timed out after ${options.timeout}ms`));
    }, options.timeout);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const error = new Error(`Codex exited with code ${code ?? signal}`);
        error.code = code;
        error.signal = signal;
        error.stderr = stderr;
        reject(error);
      }
    });
    child.stdin.end(options.input ?? '');
  });
}

async function readOptionalFile(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}
