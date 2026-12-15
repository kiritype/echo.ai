import { execFileSync } from 'node:child_process'

const repo = 'kiritype/echo.ai'
const actions = 15368 // github.com/apps/github-actions
const checks = ['Echo policy', 'Echo Linux', 'Echo Windows']
const branches = ['main', 'staging', 'dev'] as const

export function protection(branch: (typeof branches)[number]) {
  return {
    name: 'Echo CI · ' + branch,
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['refs/heads/' + branch], exclude: [] } },
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'pull_request',
        parameters: {
          allowed_merge_methods: ['merge'],
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: true,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          required_status_checks: checks.map((context) => ({ context, integration_id: actions })),
          // Promotion PRs cannot merge main back to staging or staging back to dev.
          strict_required_status_checks_policy: branch === 'dev',
        },
      },
    ],
  }
}

// Compare only declared settings. GitHub adds metadata and can reorder rules.
function matches(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected))
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((v) => actual.some((entry) => matches(v, entry)))
    )
  if (expected && typeof expected === 'object')
    return (
      !!actual &&
      typeof actual === 'object' &&
      Object.entries(expected).every(([key, value]) => matches(value, Reflect.get(actual, key)))
    )
  return expected === actual
}

type Api = (path: string, body?: object) => unknown

function github(path: string, body?: object): unknown {
  const method = body ? ['--method', 'POST', '--input', '-'] : ['--paginate', '--slurp']
  const output = execFileSync('gh', ['api', '--hostname', 'github.com', 'repos/' + repo + path, ...method], {
    input: body && JSON.stringify(body),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
    maxBuffer: 16 * 1024 * 1024,
  })
  const response = JSON.parse(output)
  if (body) return response
  return Array.isArray(response[0]) ? response.flat() : response[0]
}

export function setup(api: Api, apply: boolean) {
  const info = api('') as { id: number; default_branch: string; allow_merge_commit: boolean }
  if (info.id !== 1495679829 || info.default_branch !== 'main' || !info.allow_merge_commit)
    throw Error('kiritype/echo.ai의 기본 브랜치와 병합 커밋 허용 여부를 확인하세요.')
  const refs = api('/branches?per_page=100') as { name: string; commit: { sha: string } }[]
  const main = refs.find((b) => b.name === 'main')
  if (!main) throw Error('첫 main 푸시와 Echo CI 실행이 필요합니다. 원격 변경 없음.')
  const runs = api('/commits/' + main.commit.sha + '/check-runs?per_page=100') as {
    check_runs: { name: string; app: { id: number } | null; conclusion: string | null }[]
  }
  if (
    !checks.every((name) =>
      runs.check_runs.some((r) => r.app?.id === actions && r.name === name && r.conclusion === 'success'),
    )
  )
    throw Error('최신 main에서 Echo CI 세 검사가 성공한 뒤 실행하세요.')

  const rulesets = api('/rulesets?per_page=100') as { id: number; name: string }[]
  const writes: [string, object][] = []
  for (const branch of branches) {
    if (!refs.some((b) => b.name === branch))
      writes.push(['/git/refs', { ref: 'refs/heads/' + branch, sha: main.commit.sha }])
  }
  for (const branch of branches) {
    const desired = protection(branch)
    const current = rulesets.find((r) => r.name === desired.name)
    if (!current) writes.push(['/rulesets', desired])
    else if (!matches(desired, api('/rulesets/' + current.id)))
      throw Error(desired.name + ' 설정이 다릅니다. 기존 규칙을 덮어쓰지 않았습니다.')
  }
  if (apply) for (const [path, body] of writes) api(path, body)
  return writes
}

if (import.meta.main) {
  const mode = process.argv[2]
  try {
    if (!mode) console.log(JSON.stringify({ repo, branches, rulesets: branches.map(protection) }, null, 2))
    else if (mode === '--apply' || mode === '--check') {
      const missing = setup(github, mode === '--apply')
      if (mode === '--apply' && missing.length && setup(github, false).length)
        throw Error('생성 결과가 아직 확인되지 않았습니다. --check로 다시 확인하세요.')
      if (mode === '--check' && missing.length)
        throw Error('추가할 브랜치 또는 규칙이 ' + missing.length + '개입니다.')
      console.log('Echo 브랜치와 보호 규칙 확인 완료')
    } else throw Error('--check 또는 --apply를 사용하세요.')
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'GitHub 설정을 확인할 수 없습니다.')
    process.exitCode = 1
  }
}
