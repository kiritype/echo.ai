import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const types = 'feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert'
const workBranch = new RegExp(`^(?:${types})/[a-z0-9]+(?:-[a-z0-9]+)*$`)
const conventional = new RegExp(String.raw`^(?:${types})(?:\([\p{L}\p{N}][\p{L}\p{N}._/-]*\))?!?: \S.*$`, 'u')
const policyPath = 'scripts/git-policy.mjs'

function checkTitle(title, source) {
  if (
    typeof title !== 'string' ||
    title.trim() !== title ||
    /\p{Cc}/u.test(title) ||
    Array.from(title).length > 100 ||
    (!conventional.test(title) && !/^Revert ".+"$/.test(title))
  ) {
    throw Error(`${source} 제목은 100자 이내로 작성하세요. 예) feat(chat): 인물 검색 추가`)
  }
}

function checkPullRequest({ base, head, title, user }) {
  const sameRepo = !!base.repo?.id && base.repo.id === head.repo?.id
  if (base.ref === 'main' || base.ref === 'staging') {
    const source = base.ref === 'main' ? 'staging' : 'dev'
    if (!sameRepo || head.ref !== source)
      throw Error(`${base.ref} 대상 PR은 같은 저장소의 ${source} 브랜치에서 열어 주세요.`)
  } else if (base.ref === 'dev') {
    const bot = sameRepo && user?.login === 'dependabot[bot]' && head.ref.startsWith('dependabot/')
    if (!bot && !workBranch.test(head.ref))
      throw Error('작업 브랜치 이름에 변경 유형과 영문 소문자, 숫자, 하이픈을 사용하세요. 예) fix/chat-123')
  } else {
    throw Error('PR 대상은 dev, staging, main 중에서 고르세요.')
  }
  checkTitle(title, 'PR')
  checkRange(base.sha, head.sha, false)
}

function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: 'pipe' })
  } catch {
    throw Error('Git 기록을 읽을 수 없습니다. 양쪽 커밋을 포함한 전체 기록을 가져오세요.')
  }
}

function checkRange(before, after, push) {
  const sha = /^[a-f0-9]{40}$/
  if (![before, after].every((id) => typeof id === 'string' && sha.test(id)))
    throw Error('커밋 범위에 올바른 SHA가 필요합니다.')
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false')
    throw Error('전체 기록이 필요합니다. checkout의 fetch-depth를 0으로 지정하세요.')

  const start = /^0+$/.test(before) ? [] : [before]
  // A new branch may contain the entire history. Exclude only the parents of the
  // first policy commit so the adoption commit itself is still checked.
  if (push && (!start.length || !git('ls-tree', before, '--', policyPath))) {
    const first = git(
      'log',
      '--reverse',
      '--topo-order',
      '--diff-filter=A',
      '--format=%H',
      after,
      '--',
      policyPath,
    ).split('\n')[0]
    if (first) start.push(first + '^@')
  }

  // Traverse the DAG instead of relying on the event's potentially truncated list.
  const log = git('log', '--no-merges', '-z', '--format=%H%x00%B', after, '--not', ...start, '--')
  const entries = log.split('\0')
  for (let i = 0; i < entries.length - 1; i += 2) {
    checkTitle(entries[i + 1].split(/\r?\n/, 1)[0], '커밋 ' + entries[i].slice(0, 10))
  }
}

function main() {
  if (process.argv[2] === '--message-file') {
    const message = readFileSync(process.argv[3], 'utf8')
    const title = message.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#'))
    const merge = spawnSync('git', ['rev-parse', '--quiet', '--verify', 'MERGE_HEAD'], { stdio: 'ignore' })
    if (merge.status !== 0) checkTitle(title, '커밋')
    return
  }
  const { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path } = process.env
  if (!path) throw Error('커밋 파일을 검사하려면 --message-file 옵션에 파일 경로를 지정하세요.')
  const event = JSON.parse(readFileSync(path, 'utf8'))
  if (name === 'pull_request') checkPullRequest(event.pull_request)
  else if (name === 'workflow_dispatch') checkRange('0'.repeat(40), process.env.GITHUB_SHA, true)
  else if (name === 'push') {
    if (!event.deleted) checkRange(event.before, event.after, true)
  } else throw Error('pull_request, push, workflow_dispatch 이벤트만 지원합니다.')
}

try {
  main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
