import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson } from '../storage/json-store.js';

const MODEL_REFRESH_MS = 6 * 60 * 60 * 1000;
const modelRefreshes = new Map();

export async function modelAccessScope(codexPath) {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const auth = await readOptionalFile(join(home, 'auth.json')) ?? '';
  let executable = codexPath;
  try {
    const target = await realpath(codexPath);
    const info = await stat(target);
    executable = `${target}:${info.size}:${info.mtimeMs}`;
  } catch { /* Missing executables are rejected by the availability probe. */ }
  return createHash('sha256').update(executable + '\n' + home + '\n' + auth).digest('hex');
}

export async function verifiedCodexModels(llm) {
  const path = join(llm.rootPath, 'data/runtime/codex-model-access.json');
  let access;
  try { access = await readJson(path, {}); } catch { access = {}; }
  const scope = await modelAccessScope(llm.codexPath);
  const sameAccount = access.scope === scope;
  const checkedAt = Date.parse(access.checkedAt ?? '');
  if (!sameAccount || !Number.isFinite(checkedAt) || Date.now() - checkedAt >= MODEL_REFRESH_MS) {
    void refreshCodexModels(llm).catch((error) => llm.logger.warn?.('[llm] model refresh failed', error.message));
  }
  return sameAccount ? access.models ?? [] : [];
}

export async function refreshCodexModels(llm) {
  if (modelRefreshes.has(llm.rootPath)) return modelRefreshes.get(llm.rootPath);
  const refresh = (async () => {
    const scope = await modelAccessScope(llm.codexPath);
    const checked = new Map();
    async function probe(model) {
      try {
        const output = await runProcess(llm.codexPath, ['exec', '--model', model.id,
          '-c', 'model_reasoning_effort="low"',
          '--ephemeral', '--sandbox', 'read-only', '--skip-git-repo-check', '--color', 'never', '-',
        ], { cwd: llm.rootPath, env: process.env, timeout: Math.min(llm.timeoutMs, 30_000),
          input: 'Teste de disponibilidade. Nao uses ferramentas nem consultes ficheiros. Responde apenas LUME_OK.' });
        if (output.stdout.trim() === 'LUME_OK') checked.set(model.id, model);
      } catch { /* An advertised model is not selectable until this account can run it. */ }
    }
    // Starting the CLI refreshes its account-specific model cache before discovery.
    if (llm.model) await probe({ id: llm.model, name: llm.model });
    for (const model of await listCodexModels()) {
      if (!checked.has(model.id)) await probe(model);
      if (checked.has(model.id)) checked.set(model.id, model);
    }
    if (scope !== await modelAccessScope(llm.codexPath)) throw new Error('Codex account changed during validation');
    const models = [...checked.values()];
    await writeJson(join(llm.rootPath, 'data/runtime/codex-model-access.json'), {
      scope, checkedAt: new Date().toISOString(), models,
    });
    return models;
  })();
  modelRefreshes.set(llm.rootPath, refresh);
  try { return await refresh; } finally { modelRefreshes.delete(llm.rootPath); }
}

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
