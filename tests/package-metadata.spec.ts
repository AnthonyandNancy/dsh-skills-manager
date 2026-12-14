import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as Record<string, any>

describe('publishable DSH Bundle metadata', () => {
  it('declares a bundle patch and prebuilt client export', () => {
    expect(packageJson.private).not.toBe(true)
    expect(packageJson.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(packageJson.dsh.client.inject).toContain('@deepseek-ai/dsh-client-ui-primitives')
    expect(packageJson.exports['./client'].default).toBe('./lib/client.js')
    expect(packageJson.files).toEqual(expect.arrayContaining(['lib', 'cordis.patch.yml', 'README.md', 'README.zh.md', 'LICENSE']))
    expect(packageJson.scripts.prepack).toBeTruthy()
  })

  it('declares the DSH 0.3 client and remote contract', () => {
    const dshPeerNames = [
      '@deepseek-ai/dsh-api-remotes',
      '@deepseek-ai/dsh-client-connection',
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-primitives',
      '@deepseek-ai/dsh-client-ui-renderer',
      '@deepseek-ai/dsh-client-ui-settings',
      '@deepseek-ai/dsh-client-ui-slots',
      '@deepseek-ai/dsh-home-paths',
      '@deepseek-ai/dsh-host-webserver',
      '@deepseek-ai/dsh-settings',
      '@deepseek-ai/dsh-skill',
    ]

    for (const name of dshPeerNames) {
      expect(packageJson.peerDependencies[name]).toBe('>=0.3.0-rc.1 <0.4')
      expect(packageJson.devDependencies[name]).toBe('0.3.0-rc.1')
    }

    expect(packageJson.peerDependenciesMeta['@deepseek-ai/dsh-host-webserver']).toEqual({ optional: true })
    expect(packageJson.peerDependenciesMeta['@deepseek-ai/dsh-settings']).toEqual({ optional: true })
    expect(packageJson.dsh.client.inject).toContain('@deepseek-ai/dsh-api-remotes')
    expect(packageJson.dsh.client.inject).toContain('@deepseek-ai/dsh-client-ui-renderer')
    expect(packageJson.peerDependencies['@deepseek-ai/dsh-client-runtime']).toBeUndefined()
    expect(packageJson.devDependencies['@deepseek-ai/dsh-client-runtime']).toBeUndefined()
  })

  it('declares the compatible Cordis, Schemastery, and React 19 runtime', () => {
    expect(packageJson.peerDependencies['@deepseek-ai/cordis']).toBe('>=4.2.0 <5')
    expect(packageJson.peerDependencies['@deepseek-ai/schemastery']).toBe('>=3.20.0 <4')
    expect(packageJson.devDependencies['@deepseek-ai/cordis']).toBe('4.2.0')
    expect(packageJson.devDependencies['@deepseek-ai/schemastery']).toBe('3.20.0')
    expect(packageJson.peerDependencies.react).toBe('^19.3.1')
    expect(packageJson.peerDependencies['react-dom']).toBe('^19.3.1')
    expect(packageJson.devDependencies.react).toBe('^19.3.1')
    expect(packageJson.devDependencies['react-dom']).toBe('^19.3.1')
    expect(packageJson.devDependencies['@types/react']).toBe('~19.3.1')
    expect(packageJson.devDependencies['@types/react-dom']).toBe('~19.3.0')
  })

  it('keeps the built entry in the repository so git installs need no build approval', async () => {
    const ignored = (await readFile(new URL('../.gitignore', import.meta.url), 'utf8')).split(/\r?\n/).map(line => line.trim())
    expect(ignored).not.toContain('lib/')
    for (const file of ['../lib/index.js', '../lib/client.js']) {
      expect(existsSync(fileURLToPath(new URL(file, import.meta.url)))).toBe(true)
    }
  })
})
