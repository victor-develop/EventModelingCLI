import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseYaml, stringifyYaml } from './yaml-utils';
import { UnsafeProjectPathError } from './path-conventions';

export function readYamlFile<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath, 'utf-8');
  return parseYaml(content) as T;
}

export function writeYamlFile(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  // Write beside the target and rename, so an interruption never leaves half a file.
  const tempPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tempPath, stringifyYaml(data), 'utf-8');
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
}

export function listYamlFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) {
      throw new UnsafeProjectPathError(entry.name);
    } else if (entry.isDirectory()) {
      files.push(...listYamlFiles(full));
    } else if (entry.name.endsWith('.yaml') || entry.name.endsWith('.yml')) {
      files.push(full);
    }
  }
  return files.sort();
}

export function deleteFile(filePath: string): void {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

export function fileExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}
