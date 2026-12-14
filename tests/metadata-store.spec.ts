import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createFileMetadataStore, createMetadataStore, metadataFilePath } from '../src/storage.ts'

const sample = {
  version: 2 as const,
  externalImportCompleted: true,
  importedProvenance: [
    { skillName: 'foo', originalFingerprint: 'abc', firstImportedAt: '2026-01-01T00:00:00.000Z', sources: ['claude'] },
  ],
}

async function tempHome(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'dsh-skills-metadata-'))
}

describe('Skills Manager metadata store', () => {
  it('keeps the metadata file below the DSH home', () => {
    expect(metadataFilePath('C:/dsh')).toMatch(/skills-manager[\\/]metadata\.json$/)
    expect(metadataFilePath('C:/dsh')).toContain('dsh')
  })

  it('persists through the file and reloads it in a later process', async () => {
    const home = await tempHome()
    try {
      const path = metadataFilePath(home)
      const first = createFileMetadataStore(path)
      await first.ready()
      await first.save(sample)

      // A second store stands in for the next process: nothing carries over in memory.
      const second = createFileMetadataStore(path)
      await second.ready()
      expect(second.get().externalImportCompleted).toBe(true)
      expect(second.get().importedProvenance?.[0]?.skillName).toBe('foo')
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ version: 2, externalImportCompleted: true })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('treats a missing or corrupt file as empty instead of failing the surface', async () => {
    const home = await tempHome()
    try {
      const path = metadataFilePath(home)
      const missing = createFileMetadataStore(path)
      await missing.ready()
      expect(missing.get().externalImportCompleted).toBe(false)

      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, '{ not json', 'utf8')
      const corrupt = createFileMetadataStore(path)
      await corrupt.ready()
      expect(corrupt.get().externalImportCompleted).toBe(false)

      // A corrupt file is rewritten whole by the next save.
      await corrupt.save(sample)
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ externalImportCompleted: true })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('serializes concurrent saves so the last one is the one on disk', async () => {
    const home = await tempHome()
    try {
      const path = metadataFilePath(home)
      const store = createFileMetadataStore(path)
      await store.ready()

      await Promise.all([
        store.save({ version: 2, externalImportCompleted: false }),
        store.save({ version: 2, externalImportCompleted: true }),
        store.save({ version: 2, externalImportCompleted: false, lastScanAt: '2026-01-02T00:00:00.000Z' }),
      ])

      const onDisk = JSON.parse(await readFile(path, 'utf8'))
      expect(onDisk.lastScanAt).toBe('2026-01-02T00:00:00.000Z')
      expect(store.get().lastScanAt).toBe('2026-01-02T00:00:00.000Z')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('migrates meaningful namespace metadata into the file during ready', async () => {
    const home = await tempHome()
    try {
      const namespace = {
        get: () => sample,
        replace: async () => {},
      }
      const register = vi.fn(() => namespace)
      const ctx = { inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) } }

      const store = createMetadataStore(ctx as never, { dshHome: home })
      await store.ready()

      expect(store.get().importedProvenance?.[0]?.skillName).toBe('foo')
      expect(JSON.parse(await readFile(metadataFilePath(home), 'utf8'))).toMatchObject({
        version: 2,
        externalImportCompleted: true,
        importedProvenance: sample.importedProvenance,
      })

      const second = createMetadataStore({
        inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { describe: () => ({}) } }) },
      } as never, { dshHome: home })
      await second.ready()
      expect(second.get().importedProvenance?.[0]?.skillName).toBe('foo')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('prefers existing meaningful file metadata over a stale namespace value', async () => {
    const home = await tempHome()
    try {
      const path = metadataFilePath(home)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, JSON.stringify(sample), 'utf8')

      const namespaceValue = {
        version: 2,
        externalImportCompleted: true,
        importedProvenance: [
          { skillName: 'stale', originalFingerprint: 'stale-fingerprint', firstImportedAt: '2026-01-02T00:00:00.000Z', sources: ['cursor'] },
        ],
      }
      const namespace = {
        get: () => namespaceValue,
        replace: async () => {},
      }
      const register = vi.fn(() => namespace)
      const store = createMetadataStore({
        inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) },
      } as never, { dshHome: home })

      await store.ready()

      expect(store.get()).toEqual(sample)
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(sample)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('preserves existing legacy file records during ready migration', async () => {
    const home = await tempHome()
    try {
      const legacyRecord = {
        source: 'claude',
        originalPath: '/skills/foo.md',
        canonicalPath: '/skills/foo.md',
        fingerprint: 'legacy-fingerprint',
        name: 'foo',
        result: 'imported',
        reason: 'legacy history',
      }
      const path = metadataFilePath(home)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, JSON.stringify({ records: [legacyRecord] }), 'utf8')

      const namespace = {
        get: () => sample,
        replace: async () => {},
      }
      const register = vi.fn(() => namespace)
      const store = createMetadataStore({
        inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) },
      } as never, { dshHome: home })
      await store.ready()

      expect(JSON.parse(await readFile(path, 'utf8')).records).toEqual([legacyRecord])

      const second = createMetadataStore({
        inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { describe: () => ({}) } }) },
      } as never, { dshHome: home })
      await second.ready()
      expect(second.get().legacyRecords).toEqual([legacyRecord])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('mirrors a successful namespace save into the metadata file', async () => {
    const home = await tempHome()
    try {
      const replaced: unknown[] = []
      const namespace = {
        get: () => ({ version: 2, externalImportCompleted: false }),
        replace: async (value: unknown) => { replaced.push(value) },
      }
      const register = vi.fn(() => namespace)
      const ctx = { inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) } }

      const store = createMetadataStore(ctx as never, { dshHome: home })
      await store.ready()
      await store.save(sample)

      expect(replaced).toEqual([sample])
      expect(JSON.parse(await readFile(metadataFilePath(home), 'utf8'))).toMatchObject(sample)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('keeps the file seam available when namespace replacement fails', async () => {
    const home = await tempHome()
    try {
      const namespace = {
        get: () => ({ version: 2, externalImportCompleted: false }),
        replace: async () => { throw new Error('namespace unavailable') },
      }
      const register = vi.fn(() => namespace)
      const ctx = { inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) } }

      const store = createMetadataStore(ctx as never, { dshHome: home })
      await store.ready()
      await store.save(sample)

      expect(store.get().importedProvenance?.[0]?.skillName).toBe('foo')

      const second = createMetadataStore({
        inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { describe: () => ({}) } }) },
      } as never, { dshHome: home })
      await second.ready()
      expect(second.get().importedProvenance?.[0]?.skillName).toBe('foo')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('throws both namespace and file failures when both save seams fail', async () => {
    const home = await tempHome()
    try {
      await writeFile(join(home, 'skills-manager'), 'occupied', 'utf8')
      const namespace = {
        get: () => ({ version: 2, externalImportCompleted: false }),
        replace: async () => { throw undefined },
      }
      const register = vi.fn(() => namespace)
      const store = createMetadataStore({
        inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) },
      } as never, { dshHome: home })
      await store.ready()

      let thrown: unknown
      try {
        await store.save(sample)
      } catch (error) {
        thrown = error
      }

      expect(thrown).toBeInstanceOf(AggregateError)
      expect((thrown as AggregateError).errors).toHaveLength(2)
      expect((thrown as AggregateError).errors[0]).toBeUndefined()
      expect((thrown as AggregateError).errors[1]).toBeInstanceOf(Error)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('still persists through the settings namespace while a release exposes register()', async () => {
    const home = await tempHome()
    try {
    const replaced: unknown[] = []
    const namespace = {
      get: () => ({ version: 2, externalImportCompleted: true }),
      replace: async (value: unknown) => { replaced.push(value) },
    }
    const register = vi.fn(() => namespace)
    const ctx = { inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { register } }) } }

    const store = createMetadataStore(ctx as never, { dshHome: home })
    await store.ready()

    expect(register).toHaveBeenCalledTimes(1)
    expect(store.get().externalImportCompleted).toBe(true)

    await store.save({ version: 2, externalImportCompleted: false })
    expect(replaced).toEqual([{ version: 2, externalImportCompleted: false }])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('falls back to its own file when the settings seam registers no namespaces (0.1.7)', async () => {
    const home = await tempHome()
    try {
      // 0.1.7's ctx.settings is SettingsForms: describe/update/configure, no register.
      const ctx = { inject: (_names: string[], callback: (scope: unknown) => void) => { callback({ settings: { describe: () => ({}) } }) } }

      const store = createMetadataStore(ctx as never, { dshHome: home })
      await store.ready()
      expect(store.get().externalImportCompleted).toBe(false)

      await store.save(sample)
      const onDisk = JSON.parse(await readFile(metadataFilePath(home), 'utf8'))
      expect(onDisk.externalImportCompleted).toBe(true)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
