// Vitest global setup: migrate one PGlite for the whole run and save its data
// directory, so test workers copy it instead of each migrating at the same time.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { buildTemplate } from './pgtemplate';

export default async function setup(project: TestProject) {
	const dir = mkdtempSync(join(tmpdir(), 'trail-pg-'));
	const path = join(dir, 'template.tar');
	writeFileSync(path, Buffer.from(await (await buildTemplate()).arrayBuffer()));
	project.provide('pgTemplate', path);
	return () => rmSync(dir, { recursive: true, force: true });
}
