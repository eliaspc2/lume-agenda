import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexLlm, refreshCodexModels, verifiedCodexModels, modelAccessScope } from '../src/assistant/codex-llm.js';

test('model catalog exposes only account-tested models and discovers newly available models on refresh', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-verified-models-'));
  const previousHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = root;
  try {
    await mkdir(join(root, 'data/runtime'), { recursive: true });
    const cli = join(root, 'fake-codex');
    await writeFile(cli, `#!${process.execPath}\nprocess.stdin.resume();process.stdin.on('end',()=>{if(process.argv.includes('denied'))process.exit(1);else console.log('LUME_OK');});\n`, { mode: 0o700 });
    const cache = { models: [
      { slug: 'allowed', display_name: 'Allowed', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }] },
      { slug: 'denied', display_name: 'Denied', visibility: 'list' },
    ] };
    await writeFile(join(root, 'auth.json'), JSON.stringify({ account: 'first' }));
    await writeFile(join(root, 'models_cache.json'), JSON.stringify(cache));
    const llm = new CodexLlm({ rootPath: root, settings: { codexPath: cli, model: 'denied' } });
    assert.deepEqual((await refreshCodexModels(llm)).map((m) => m.id), ['allowed']);
    assert.deepEqual((await verifiedCodexModels(llm)).map((m) => m.id), ['allowed']);
    cache.models.push({ slug: 'new-model', display_name: 'New model', visibility: 'list' });
    await writeFile(join(root, 'models_cache.json'), JSON.stringify(cache));
    assert.deepEqual((await refreshCodexModels(llm)).map((m) => m.id), ['allowed', 'new-model']);
    const firstScope = await modelAccessScope(cli);
    await writeFile(join(root, 'auth.json'), JSON.stringify({ account: 'second' }));
    assert.notEqual(await modelAccessScope(cli), firstScope);
    assert.deepEqual(await verifiedCodexModels(llm), []);
    await refreshCodexModels(llm);
    const beforeUpgrade = await modelAccessScope(cli);
    await writeFile(cli, `#!${process.execPath}\nconsole.log('new CLI version');\n`, { mode: 0o700 });
    assert.notEqual(await modelAccessScope(cli), beforeUpgrade);
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await rm(root, { recursive: true, force: true });
  }
});

test('Codex process receives model and configured reasoning, or inherits the default', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-codex-args-'));
  try {
    const cli = join(root, 'fake-codex');
    await writeFile(cli, `#!${process.execPath}\nprocess.stdin.resume(); process.stdin.on('end', () => console.log(JSON.stringify(process.argv.slice(2))));\n`, { mode: 0o700 });
    const llm = new CodexLlm({ rootPath: root, settings: { enabled: true, codexPath: cli, model: 'fixture-model', reasoningEffort: 'high' } });
    const args = JSON.parse(await llm.generate('test'));
    assert.equal(args[args.indexOf('--model') + 1], 'fixture-model');
    assert.equal(args[args.indexOf('-c') + 1], 'model_reasoning_effort="high"');
    llm.reasoningEffort = null;
    assert.ok(!JSON.parse(await llm.generate('test')).includes('-c'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
