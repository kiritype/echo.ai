import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkVersion } from '../scripts/check-release.ts'
import { protection, setup } from '../scripts/setup-github.ts'

test('release tags have a stable version shared by npm and its lockfile', () => {
  assert.equal(checkVersion('v0.1.0', '0.1.0', '0.1.0', '0.1.0'), 'main')
  for (const tag of ['v0.1', 'v0.01.0', '0.1.0', 'v0.1.0-rc.1', 'v1.0.0', 'v0.1.0/extra']) {
    assert.throws(() => checkVersion(tag, '0.1.0', '0.1.0', '0.1.0'))
  }
  assert.throws(() => checkVersion('v0.1.0', '0.1.0', '0.1.0', '0.1.1'))
  assert.throws(() => checkVersion('v0.1.0', '0.1.0', '0.1.1', '0.1.0'))
})

test('only numbered RC tags matching both manifests can publish from staging as prereleases', () => {
  const rc = '0.1.5-rc.1'
  assert.equal(checkVersion('v' + rc, rc, rc, rc), 'staging')
  assert.throws(() => checkVersion('v' + rc, rc, rc, '0.1.5'))
  assert.throws(() => checkVersion('v0.1.5', rc, rc, rc))
  for (const suffix of ['rc', 'rc.0', 'rc.01', 'beta.1', 'rc.1.1', 'rc.2+build']) {
    const version = '0.1.5-' + suffix
    assert.throws(() => checkVersion('v' + version, version, version, version))
  }
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  assert.match(workflow, /--prerelease --latest=false/)
})

const contexts = ['Echo policy', 'Echo Linux', 'Echo Windows']
test('required status checks correspond to the workflow job names', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  for (const name of contexts) assert.match(workflow, new RegExp('^    name: ' + name + '$', 'm'))
  for (const name of ['main', 'staging', 'dev'] as const) {
    const rule = protection(name)
    assert.deepEqual(rule.conditions.ref_name.include, ['refs/heads/' + name])
    const required = rule.rules.find((r) => r.type === 'required_status_checks')!.parameters!
    assert.deepEqual(
      required.required_status_checks?.map((c) => c.context),
      contexts,
    )
    assert.equal(required.strict_required_status_checks_policy, name === 'dev')
  }
})

function remote() {
  const writes: string[] = []
  const refs = [{ name: 'main', commit: { sha: 'main-sha' } }]
  const checks = contexts.map((name) => ({ name, conclusion: 'success', app: { id: 15368 } }))
  const rules: ReturnType<typeof protection>[] = []
  function api(path: string, body?: object): unknown {
    if (body) {
      writes.push(path)
      if (path === '/git/refs' && 'ref' in body && 'sha' in body) {
        assert.equal(body.sha, 'main-sha')
        refs.push({ name: String(body.ref).slice(11), commit: { sha: 'main-sha' } })
      } else if (path === '/rulesets') rules.push(body as ReturnType<typeof protection>)
      else assert.fail(path)
      return
    }
    if (!path) return { id: 1495679829, default_branch: 'main', allow_merge_commit: true }
    if (path.startsWith('/branches?')) return refs
    if (path.startsWith('/commits/main-sha/check-runs?')) return { check_runs: checks }
    if (path.startsWith('/rulesets?')) return rules.map(({ name }, id) => ({ id, name }))
    if (path.startsWith('/rulesets/')) return rules[Number(path.split('/')[2])]
    assert.fail(path)
  }
  return { api, refs, checks, writes, rules }
}

test('bootstrap requires green main, preserves existing branches, and is idempotent', () => {
  const { api, refs, checks, writes, rules } = remote()
  const main = refs.pop()!
  assert.throws(() => setup(api, true), /첫 main/)
  refs.push(main, { name: 'dev', commit: { sha: 'old' } })
  checks[0].conclusion = 'failure'
  assert.throws(() => setup(api, true), /세 검사/)
  checks[0].conclusion = 'success'
  assert.equal(setup(api, false).length, 4)
  assert.deepEqual(writes, [])
  setup(api, true)
  assert.equal(refs[1].commit.sha, 'old')
  assert.deepEqual(writes, ['/git/refs', '/rulesets', '/rulesets', '/rulesets'])
  assert.deepEqual(setup(api, true), [])
  rules[0].enforcement = 'disabled'
  assert.throws(() => setup(api, true), /덮어쓰지/)
  assert.equal(writes.length, 4)
})
