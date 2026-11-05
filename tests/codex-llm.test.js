import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexLlm } from '../src/assistant/codex-llm.js';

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
