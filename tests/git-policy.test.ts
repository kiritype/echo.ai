import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const policy = fileURLToPath(new URL('../scripts/git-policy.mjs', import.meta.url))

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'echo-policy-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  // Loose objects in a disposable bare repository. No working tree, refs, or user identity.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)))
  const git = (args: string[], input = '') =>
    execFileSync('git', args, { cwd, env, input, encoding: 'utf8' }).trim()
  git(['init', '--quiet', '--bare', '--object-format=sha1'])
  const blob = git(['hash-object', '-w', '--stdin'], '// policy')
  const scripts = git(['mktree'], `100644 blob ${blob}\tgit-policy.mjs\n`)
  const tree = git(['mktree'], `040000 tree ${scripts}\tscripts\n`)
  const identity = 'Test <test@example.invalid> 1700000000 +0000'
  function revision(subject: string, ...parents: string[]) {
    return git(
      ['hash-object', '-t', 'commit', '-w', '--stdin'],
      [
        'tree ' + (parents.length ? tree : git(['mktree'])),
        ...parents.map((p) => 'parent ' + p),
        'author ' + identity,
        'committer ' + identity,
        '',
        subject,
        '',
      ].join('\n'),
    )
  }
  const legacy = revision('The original, pre-policy import')
  const base = revision('ci: 커밋 규칙 도입', legacy)
  const head = revision('feat(chat)!: 대화 전환 개선\n\n본문은 자유롭게 작성합니다.', base)
  function check(name: string, data: unknown, sha = head) {
    const path = join(cwd, 'event.txt')
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data))
    const result = spawnSync(
      process.execPath,
      [policy, ...(name === 'hook' ? ['--message-file', path] : [])],
      {
        cwd,
        env: { ...env, GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path, GITHUB_SHA: sha },
        encoding: 'utf8',
      },
    )
    if (result.error) throw result.error
    return result
  }
  function pr(target: string, branch: string, id = 1, title = 'feat: 인물 그룹 지원', login = 'author') {
    return {
      pull_request: {
        title,
        user: { login },
        base: { ref: target, sha: base, repo: { id: 1 } },
        head: { ref: branch, sha: head, repo: { id } },
      },
    }
  }
  return { legacy, base, head, revision, check, pr }
}

test('message hook checks the title, supports Korean and recognizes actual Git operations', (t) => {
  const { check } = fixture(t)
  for (const message of [
    'feat(chat)!: 인물 그룹 켜기\r\n\r\n본문',
    'fix: ' + '가'.repeat(95),
    'Revert "feat: 실험 기능"',
  ]) {
    assert.equal(check('hook', message).status, 0, message)
  }
  for (const message of ['bad: 요약', 'docs(): 변경', 'fix:  ', 'fix: ' + '가'.repeat(96), 'Merge fake']) {
    assert.equal(check('hook', message).status, 1, message)
  }
})

test('promotions must use the next branch in the same repo, while dev accepts contributor PRs', (t) => {
  const { check, pr } = fixture(t)
  for (const event of [
    pr('main', 'staging'),
    pr('staging', 'dev'),
    pr('dev', 'feat/chat-2', 2),
    pr('dev', 'dependabot/npm_and_yarn/foo-1', 1, 'chore(deps): update foo', 'dependabot[bot]'),
  ]) {
    assert.equal(check('pull_request', event).status, 0)
  }
  for (const event of [
    pr('main', 'dev'),
    pr('main', 'staging', 2),
    pr('staging', 'dev', 2),
    pr('dev', 'something'),
    pr('dev', 'fix/'),
    pr('dev', 'dependabot/npm_and_yarn/foo-1'),
    pr('dev', 'dependabot/npm_and_yarn/foo-1', 2, 'chore(deps): update foo', 'dependabot[bot]'),
    pr('dev', 'feat/cast', 2, '제목 규칙 위반'),
  ]) {
    assert.equal(check('pull_request', event).status, 1)
  }
})

test('a bad intermediate commit fails both PR and push, without logging untrusted input', (t) => {
  const { check, revision, base, head, pr } = fixture(t)
  const bad = revision('::warning::spoof', head)
  const tip = revision('fix: 뒤이은 변경', bad)
  const event = pr('dev', 'fix/cast')
  event.pull_request.head.sha = tip
  for (const result of [check('pull_request', event), check('push', { before: base, after: tip })]) {
    assert.equal(result.status, 1)
    assert.ok(result.stderr.includes(bad.slice(0, 7)))
    assert.doesNotMatch(result.stderr + result.stdout, /spoof/)
  }
  assert.equal(check('push', { before: bad, after: tip }).status, 0)
})

test('first push skips pre-policy commits, real merges pass, malformed ranges fail closed', (t) => {
  const { legacy, base, head, check, revision } = fixture(t)
  const other = revision('docs: change notes', base)
  const merged = revision('Merge pull request #1', head, other)
  const zero = '0'.repeat(40)
  assert.equal(check('push', { before: zero, after: merged }).status, 0)
  assert.equal(check('workflow_dispatch', {}, merged).status, 0)
  assert.equal(check('workflow_dispatch', {}, revision('bad manual run', merged)).status, 1)
  assert.equal(check('push', { before: zero, after: revision('bad adoption', legacy) }).status, 1)
  assert.equal(check('push', { before: zero, after: revision('bad title', merged) }).status, 1)
  assert.equal(check('push', { before: head, after: merged }).status, 0)
  assert.equal(check('push', { before: '--all', after: merged }).status, 1)
  assert.equal(check('push', { before: head, after: 'b'.repeat(40) }).status, 1)
})
