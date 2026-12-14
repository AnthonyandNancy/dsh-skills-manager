import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSkillAccess } from '../src/skills-access.ts'
import { listManagedSkills, getManagedSkill, deleteManagedSkill } from '../src/skills-service.ts'
import { existingSkillSnapshots } from '../src/import/importer.ts'
import { deduplicateCandidates } from '../src/import/deduplicator.ts'
import { fingerprintSkillPath } from '../src/import/fingerprint.ts'
import type { ExternalSkillCandidate } from '../src/types.ts'

const presetScope = { agentPreset: 'default' }

type Dsh03ScopeLease = {
  key: unknown
  [Symbol.asyncDispose]: () => Promise<void>
}

type Dsh03AcquireScope = (id?: string) => Promise<Dsh03ScopeLease>

function summary(name: string, index = 0) {
  return {
    name,
    description: `description ${index}`,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'user-dsh',
    provider: 'filesystem',
  }
}

function manySummaries(count: number) {
  return Array.from({ length: count }, (_, index) => summary(`skill-${index}`, index))
}

interface MockCtxOptions {
  sessions?: unknown[]
  agents?: { get?: (id: string) => unknown }
  presets?: { standingKeyFor?: () => Promise<unknown>; acquireScope?: (id?: string) => Promise<unknown> }
  registry?: {
    list?: (options: any) => Promise<any[]>
    get?: (name: string, options: any) => Promise<any>
  }
  logger?: { info?: (...args: any[]) => void; warn?: (...args: any[]) => void; error?: (...args: any[]) => void }
}

function makeCtx(options: MockCtxOptions = {}) {
  const sessions = options.sessions ?? []
  const agents = options.agents ?? {}
  const presets = options.presets
  const registry = options.registry ?? {}
  return {
    get(name: string) {
      switch (name) {
        case 'sessions': return { list: () => sessions }
        case 'agents': return agents
        case 'agentPresets': return presets
        case 'skills': return registry
        default: return undefined
      }
    },
    skills: registry,
    logger: options.logger,
  }
}

function registryWith(presetOnly: any[], globalOnly: any[] = []) {
  const list = vi.fn(async (options: any) => {
    if (options.scope === presetScope) return presetOnly
    return globalOnly
  })
  const get = vi.fn(async (name: string, options: any) => {
    if (options.scope !== presetScope) return undefined
    return {
      name,
      description: `description ${name}`,
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'user-dsh',
      provider: 'filesystem',
      path: `/dsh/skills/${name}/SKILL.md`,
    }
  })
  return { list, get }
}

async function tempDshHome(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'dsh-skills-scope-'))
}

describe('skills scope resolution', () => {
  it('lists default preset skills when sessions exist but no live agent is available', async () => {
    const registry = registryWith(manySummaries(300))
    const agentsGet = vi.fn(() => undefined)
    const ctx = makeCtx({
      sessions: [{ id: 'stale', agentPreset: 'other', header: { cwd: '/other' } }],
      agents: { get: agentsGet },
      presets: { standingKeyFor: vi.fn(async () => presetScope) },
      registry,
    })

    const rows = await listManagedSkills({ ctx: ctx as never, dshHome: '/tmp/dsh' })

    expect(rows).toHaveLength(300)
    expect(registry.list).toHaveBeenCalledWith(expect.objectContaining({ scope: presetScope }))
    expect(agentsGet).not.toHaveBeenCalled()
  })

  it('lists default preset skills when there are no sessions at all', async () => {
    const registry = registryWith(manySummaries(300))
    const ctx = makeCtx({
      sessions: [],
      presets: { standingKeyFor: vi.fn(async () => presetScope) },
      registry,
    })

    const rows = await listManagedSkills({ ctx: ctx as never, dshHome: '/tmp/dsh' })

    expect(rows).toHaveLength(300)
    expect(registry.list).toHaveBeenCalledWith(expect.objectContaining({ scope: presetScope }))
  })

  it('is not affected by stale first sessions or SessionStore order', async () => {
    const registry = registryWith(manySummaries(3))
    const sessionsList = vi.fn(() => [
      { id: 'stale', agentPreset: 'old', header: { cwd: '/stale' } },
      { id: 'current', agentPreset: 'default', header: { cwd: '/current' } },
    ])
    const ctx = {
      get(name: string) {
        switch (name) {
          case 'sessions': return { list: sessionsList }
          case 'agents': return { get: vi.fn(() => undefined) }
          case 'agentPresets': return { standingKeyFor: vi.fn(async () => presetScope) }
          case 'skills': return registry
          default: return undefined
        }
      },
      skills: registry,
    }

    const rows = await listManagedSkills({ ctx: ctx as never, dshHome: '/tmp/dsh' })

    expect(rows).toHaveLength(3)
    expect(sessionsList).not.toHaveBeenCalled()
  })

  it('uses the default preset standing scope even when the unscoped registry would be empty', async () => {
    const registry = registryWith(manySummaries(12), [])
    const ctx = makeCtx({
      sessions: [],
      presets: { standingKeyFor: vi.fn(async () => presetScope) },
      registry,
    })

    const rows = await listManagedSkills({ ctx: ctx as never, dshHome: '/tmp/dsh' })

    expect(rows).toHaveLength(12)
    expect(registry.list).toHaveBeenCalledWith(expect.objectContaining({ scope: presetScope }))
  })

  it('warns and falls back to the global skill layer when the default preset cannot be mounted', async () => {
    const registry = registryWith([], [summary('global-skill')])
    const warn = vi.fn()
    const ctx = makeCtx({
      presets: {
        standingKeyFor: vi.fn(async () => {
          throw new Error('preset composition is broken')
        }),
      },
      registry,
      logger: { warn },
    })

    const rows = await listManagedSkills({ ctx: ctx as never, dshHome: '/tmp/dsh' })

    // A preset the user is still migrating must not take the manager down: DSH's
    // own skill surface degrades the same way (skill-catalog.ts `scopeFor`).
    expect(rows.map(row => row.name)).toEqual(['global-skill'])
    expect(registry.list).toHaveBeenCalledWith(expect.not.objectContaining({ scope: presetScope }))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('default agent preset scope unavailable'), 'preset composition is broken')
  })

  it('leases the default preset scope on DSH 0.3 and releases it after every read', async () => {
    const registry = registryWith([summary('foo')])
    const dispose = vi.fn(async () => {})
    const acquireScope = vi.fn<Dsh03AcquireScope>(async (_id?: string) => ({ key: presetScope, [Symbol.asyncDispose]: dispose }))
    const ctx = makeCtx({ presets: { acquireScope }, registry })

    const access = await createSkillAccess(ctx as never)
    await access.list({})
    await access.get('foo', {})

    expect(registry.list).toHaveBeenCalledWith(expect.objectContaining({ scope: presetScope }))
    expect(registry.get).toHaveBeenCalledWith('foo', expect.objectContaining({ scope: presetScope }))
    // One read, one lease: an unreleased lease pins the preset generation.
    expect(acquireScope).toHaveBeenCalledTimes(2)
    expect(acquireScope.mock.calls.every(([id]) => id === undefined)).toBe(true)
    expect(acquireScope.mock.results.every(result => result.type === 'return')).toBe(true)
    expect(dispose).toHaveBeenCalledTimes(2)
  })

  it('holds one lease for a whole list batch', async () => {
    const registry = registryWith(manySummaries(5))
    const dispose = vi.fn(async () => {})
    const acquireScope = vi.fn<Dsh03AcquireScope>(async (_id?: string) => ({ key: presetScope, [Symbol.asyncDispose]: dispose }))
    const ctx = makeCtx({ presets: { acquireScope }, registry })

    const rows = await listManagedSkills({ ctx: ctx as never })

    expect(rows).toHaveLength(5)
    expect(acquireScope).toHaveBeenCalledTimes(1)
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('releases the scope lease even when the read throws', async () => {
    const dispose = vi.fn(async () => {})
    const ctx = makeCtx({
      presets: { acquireScope: async (_id?: string) => ({ key: presetScope, [Symbol.asyncDispose]: dispose }) },
      registry: { list: vi.fn(async () => { throw new Error('registry exploded') }) },
    })

    await expect(listManagedSkills({ ctx: ctx as never })).rejects.toThrow('registry exploded')
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('keeps the list result and warns when the scope disposer rejects', async () => {
    const registry = registryWith([summary('foo')])
    const dispose = vi.fn(async () => { throw new Error('dispose failed') })
    const warn = vi.fn()
    const acquireScope = vi.fn<Dsh03AcquireScope>(async (_id?: string) => ({ key: presetScope, [Symbol.asyncDispose]: dispose }))
    const ctx = makeCtx({
      presets: { acquireScope },
      registry,
      logger: { warn },
    })

    const rows = await listManagedSkills({ ctx: ctx as never })

    expect(rows.map(row => row.name)).toEqual(['foo'])
    expect(warn).toHaveBeenCalledWith(
      '[dsh-skills-manager] failed to release the default agent preset scope lease: %s',
      'dispose failed',
    )
  })

  it('warns and lists the global layer when DSH 0.3 refuses to lease the default preset', async () => {
    const registry = registryWith([], [summary('global-skill')])
    const warn = vi.fn()
    const ctx = makeCtx({
      presets: { acquireScope: vi.fn(async () => { throw new Error('agent-preset/invalid') }) },
      registry,
      logger: { warn },
    })

    const rows = await listManagedSkills({ ctx: ctx as never })

    expect(rows.map(row => row.name)).toEqual(['global-skill'])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('default agent preset scope unavailable'),
      'agent-preset/invalid',
    )
  })

  it('treats a lease without a scope key as the global layer and still releases it', async () => {
    const dispose = vi.fn(async () => {})
    const registry = registryWith([], [summary('global-skill')])
    const ctx = makeCtx({
      presets: { acquireScope: async () => ({ [Symbol.asyncDispose]: dispose }) },
      registry,
    })

    const rows = await listManagedSkills({ ctx: ctx as never })

    expect(rows.map(row => row.name)).toEqual(['global-skill'])
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('keeps list and get on the same resolved scope', async () => {
    const registry = registryWith([summary('foo')])
    const ctx = makeCtx({
      presets: { standingKeyFor: vi.fn(async () => presetScope) },
      registry,
    })

    const access = await createSkillAccess(ctx as never)
    await access.list({})
    await access.get('foo', {})

    expect(registry.list).toHaveBeenCalledWith(expect.objectContaining({ scope: presetScope }))
    expect(registry.get).toHaveBeenCalledWith('foo', expect.objectContaining({ scope: presetScope }))
  })

  it('lets get/delete address skills through the same scope as list', async () => {
    const dir = await tempDshHome()
    try {
      const dshHome = dir
      const skillDir = join(dshHome, 'skills', 'foo')
      await mkdir(skillDir, { recursive: true })
      await writeFile(join(skillDir, 'SKILL.md'), '---\nname: foo\ndescription: d\n---\nBody')
      const skillPath = join(skillDir, 'SKILL.md')
      const registry = {
        list: vi.fn(async (options: any) => options.scope === presetScope ? [summary('foo')] : []),
        get: vi.fn(async (name: string, options: any) => {
          if (options.scope !== presetScope) return undefined
          return {
            name,
            description: 'd',
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'user-dsh',
            provider: 'filesystem',
            path: skillPath,
          }
        }),
      }
      const ctx = makeCtx({
        presets: { standingKeyFor: vi.fn(async () => presetScope) },
        registry,
      })

      const detail = await getManagedSkill({ ctx: ctx as never, dshHome }, 'foo')
      expect(detail.name).toBe('foo')
      expect(registry.get).toHaveBeenCalledWith('foo', expect.objectContaining({ scope: presetScope }))

      await deleteManagedSkill({ ctx: ctx as never, dshHome }, 'foo')
      expect(registry.get).toHaveBeenLastCalledWith('foo', expect.objectContaining({ scope: presetScope }))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('shows an existing DSH skill in the table and still reports it as duplicate to the importer', async () => {
    const dir = await tempDshHome()
    try {
      const dshHome = dir
      const skillDir = join(dshHome, 'skills', 'foo')
      await mkdir(skillDir, { recursive: true })
      await writeFile(join(skillDir, 'SKILL.md'), '---\nname: foo\ndescription: d\n---\nBody')
      const fingerprint = await fingerprintSkillPath(skillDir)
      const skillPath = join(skillDir, 'SKILL.md')
      const registry = {
        list: vi.fn(async (options: any) => options.scope === presetScope ? [summary('foo')] : []),
        get: vi.fn(async (name: string, options: any) => ({
          name,
          description: 'd',
          invocation: { modelInvocable: true, userInvocable: true },
          source: 'user-dsh',
          provider: 'filesystem',
          path: skillPath,
        })),
      }
      const ctx = makeCtx({
        presets: { standingKeyFor: vi.fn(async () => presetScope) },
        registry,
      })

      const rows = await listManagedSkills({ ctx: ctx as never, dshHome })
      expect(rows.map(row => row.name)).toEqual(['foo'])

      const snapshots = await existingSkillSnapshots(ctx as never)
      expect(snapshots[0]?.name).toBe('foo')
      expect(snapshots[0]?.fingerprint).toBe(fingerprint)

      const candidate: ExternalSkillCandidate = {
        source: 'claude',
        rootPath: join(dir, 'external'),
        skillPath: join(dir, 'external', 'foo'),
        skillMdPath: join(dir, 'external', 'foo', 'SKILL.md'),
        canonicalPath: join(dir, 'external', 'foo'),
        name: 'foo',
        description: 'd',
        fingerprint,
      }
      const dedup = deduplicateCandidates([candidate], snapshots)
      expect(dedup.items[0]?.result).toBe('duplicate')
      expect(dedup.toImport).toHaveLength(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps importer dedup idempotent across repeated scans', async () => {
    const dir = await tempDshHome()
    try {
      const dshHome = dir
      const skillDir = join(dshHome, 'skills', 'foo')
      await mkdir(skillDir, { recursive: true })
      await writeFile(join(skillDir, 'SKILL.md'), '---\nname: foo\ndescription: d\n---\nBody')
      const fingerprint = await fingerprintSkillPath(skillDir)
      const skillPath = join(skillDir, 'SKILL.md')
      const registry = {
        list: vi.fn(async (options: any) => options.scope === presetScope ? [summary('foo')] : []),
        get: vi.fn(async (name: string, options: any) => ({
          name,
          description: 'd',
          invocation: { modelInvocable: true, userInvocable: true },
          source: 'user-dsh',
          provider: 'filesystem',
          path: skillPath,
        })),
      }
      const ctx = makeCtx({
        presets: { standingKeyFor: vi.fn(async () => presetScope) },
        registry,
      })

      const candidate: ExternalSkillCandidate = {
        source: 'claude',
        rootPath: join(dir, 'external'),
        skillPath: join(dir, 'external', 'foo'),
        skillMdPath: join(dir, 'external', 'foo', 'SKILL.md'),
        canonicalPath: join(dir, 'external', 'foo'),
        name: 'foo',
        description: 'd',
        fingerprint,
      }

      const first = deduplicateCandidates([candidate], await existingSkillSnapshots(ctx as never))
      const second = deduplicateCandidates([candidate], await existingSkillSnapshots(ctx as never))

      expect(first.items[0]?.result).toBe('duplicate')
      expect(second.items[0]?.result).toBe('duplicate')
      expect(first.toImport).toHaveLength(0)
      expect(second.toImport).toHaveLength(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
