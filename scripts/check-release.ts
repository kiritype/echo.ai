import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export function checkVersion(tag: string, version: string, lock: string, root: string) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    throw Error('배포 태그는 v0.1.0 형식이어야 합니다.')
  }
  if (tag !== 'v' + version || lock !== version || root !== version) {
    throw Error('태그와 package.json, package-lock.json의 버전이 일치해야 합니다.')
  }
}

if (import.meta.main) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  checkVersion(process.env.GITHUB_REF_NAME ?? '', pkg.version, lock.version, lock.packages[''].version)
  // The checkout is detached at the pushed tag. Never publish a development-only commit.
  execFileSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main'])
}
