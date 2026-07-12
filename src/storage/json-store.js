import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const fileOperations = new Map();

export async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return structuredClone(fallback);
    }

    throw error;
  }
}

export async function writeJson(filePath, value) {
  return queueFileOperation(filePath, () => writeJsonDirect(filePath, value));
}

export async function updateJson(filePath, fallback, update) {
  return queueFileOperation(filePath, async () => {
    const current = await readJson(filePath, fallback);
    const next = await update(current);
    await writeJsonDirect(filePath, next);
    return next;
  });
}

async function writeJsonDirect(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(tempPath, filePath);
}

async function queueFileOperation(filePath, operation) {
  const previous = fileOperations.get(filePath) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  fileOperations.set(filePath, next);
  try {
    return await next;
  } finally {
    if (fileOperations.get(filePath) === next) {
      fileOperations.delete(filePath);
    }
  }
}

export async function readText(filePath, fallback = null) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return fallback;
    }

    throw error;
  }
}

export async function writeText(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, value.endsWith('\n') ? value : `${value}\n`, 'utf8');
}
