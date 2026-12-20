import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { build } from 'esbuild'
import sharp from 'sharp'
import { ZipFile } from 'yazl'
import { modelDirectory, modelFiles, modelRevision, readModelFile } from '../../server/embeddings/embeddingModel.ts'

if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  typeof DatabaseSync.prototype.serialize !== 'function' ||
  typeof DatabaseSync.prototype.deserialize !== 'function'
) {
  throw Error('데이터 보호를 지원하는 Windows x64용 Node.js 24.16.0 이상이 필요합니다.')
}
process.chdir(resolve(import.meta.dirname, '../..'))
const text = (file) => readFileSync(file, 'utf8')
const version = JSON.parse(text('package.json')).version
const name = 'Echo-AI-windows-x64.zip'
const native = ['sharp', '@img/sharp-win32-x64', '@img/colour', 'detect-libc', 'semver']

async function launcher(dir) {
  // Use the same mark as the browser app in a PNG-backed, single-image ICO.
  const png = await sharp('public/echo.svg', { density: 384 }).resize(128, 128).png().toBuffer()
  const head = Buffer.alloc(22)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(1, 4)
  head[6] = head[7] = 128
  head.writeUInt16LE(1, 10)
  head.writeUInt16LE(32, 12)
  head.writeUInt32LE(png.length, 14)
  head.writeUInt32LE(head.length, 18)
  const icon = join(dir, 'echo.ico')
  writeFileSync(icon, Buffer.concat([head, png]))
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw Error('package.json 버전을 확인하세요.')
  const metadata = join(dir, 'version.cs')
  const numeric = version.split('-')[0] + '.0'
  writeFileSync(
    metadata,
    `[assembly: System.Reflection.AssemblyVersion("${numeric}")]\n` +
      `[assembly: System.Reflection.AssemblyFileVersion("${numeric}")]\n` +
      `[assembly: System.Reflection.AssemblyInformationalVersion("${version}")]\n`,
  )
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  execFileSync(
    compiler,
    [
      '/nologo',
      '/codepage:65001',
      '/target:winexe',
      '/optimize+',
      '/platform:x64',
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      '/win32icon:' + icon,
      '/out:' + join(dir, 'Echo.exe'),
      metadata,
      join(import.meta.dirname, 'Launcher.cs'),
      join(import.meta.dirname, 'TrayContext.cs'),
    ],
    { windowsHide: true, stdio: 'inherit' },
  )
}

// Some runner distributions install just node.exe without its accompanying license.
async function nodeLicense() {
  const home = dirname(process.execPath)
  for (const name of ['LICENSE', 'LICENSE.txt', '../LICENSE', '../LICENSE.txt']) {
    const file = join(home, name)
    if (existsSync(file) && text(file).includes('Copyright Node.js contributors')) return text(file)
  }
  const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`, {
    signal: AbortSignal.timeout(30000),
  })
  const license = await response.text()
  if (!response.ok || !license.includes('Copyright Node.js contributors'))
    throw Error('Node.js LICENSE 확인 실패')
  return license
}

function notices(inputs) {
  const frontend = [
    'dompurify',
    'react',
    'react-dom',
    'scheduler',
    'lucide-react',
    'marked',
    'qrcode.react',
    'fflate',
    'pdf-lib',
    '@pdf-lib/standard-fonts',
    '@pdf-lib/upng',
    'pako',
    'pdf-lib/node_modules/tslib',
    'acorn',
    'acorn-jsx',
  ]
  const packages = new Set([...native, ...frontend].map((name) => 'node_modules/' + name))
  for (const file of Object.keys(inputs)) {
    const root = file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
    if (root) packages.add(root)
  }
  const dependency = (name) => {
    const { version } = JSON.parse(text(join('node_modules', name, 'package.json')))
    return name + ' ' + version
  }
  const sections = [
    'QR Code generator library (TypeScript), bundled with qrcode.react\n' +
      'Copyright (c) Project Nayuki. MIT License (see LICENSE.txt for terms).',
    'intfloat/multilingual-e5-small · INT8 ONNX and tokenizer (MIT, see E5-LICENSE.txt)\n' +
      'https://huggingface.co/Xenova/multilingual-e5-small/tree/' + modelRevision,
    dependency('onnxruntime-node') + ' and ' + dependency('onnxruntime-common') + ' (MIT)\n' +
      'See ONNXRUNTIME-LICENSE.txt and ONNXRUNTIME-NOTICES.txt.',
    dependency('pretendard') + ' (SIL Open Font License 1.1)',
    text('node_modules/pretendard/dist/LICENSE.txt'),
    // The browser fork's npm tarball contains its MIT declaration but omits the license file.
    dependency('@pdf-lib/fontkit') +
      ' · Andrew Dillon, based on fontkit (MIT)\n' + text('packaging/windows/licenses/FONTKIT-LICENSE.txt'),
    text('node_modules/@img/sharp-win32-x64/README.md'),
    'libvips source and build instructions: https://github.com/lovell/sharp-libvips\n' +
      text('node_modules/@img/sharp-win32-x64/versions.json'),
  ]
  for (const root of [...packages].sort()) {
    const { name, version } = JSON.parse(text(join(root, 'package.json')))
    const names = readdirSync(root).filter((x) => /^(licen[cs]e|copying|notice)\b/i.test(x))
    if (name === 'data-uri-to-buffer') names.push('README.md') // Includes its MIT license.
    if (!names.length) throw Error('라이선스를 확인하세요. ' + root)
    sections.push(name + ' ' + version, ...names.map((f) => text(join(root, f))))
  }
  return sections.join('\r\n\r\n')
}

async function pack(dir) {
  for (const file of modelFiles) readModelFile(modelDirectory, file)
  await launcher(dir)
  const bundle = await build({
    entryPoints: { server: 'packaging/windows/entry.ts', embeddingWorker: 'server/embeddings/embeddingWorker.ts' },
    platform: 'node',
    target: 'node24.16',
    format: 'cjs',
    bundle: true,
    define: {
      ECHO_VERSION: JSON.stringify(version),
      ECHO_WORKER_FILE: JSON.stringify('embeddingWorker.cjs'),
      'import.meta.dirname': '__dirname',
    },
    external: ['sharp', 'onnxruntime-node'],
    outdir: dir,
    outExtension: { '.js': '.cjs' },
    metafile: true,
    legalComments: 'eof',
  })
  const license = await nodeLicense()
  const thirdParty = notices(bundle.metafile.inputs)
  const zip = new ZipFile()
  zip.on('error', (err) => zip.outputStream.destroy(err))
  const addText = (path, value) => zip.addBuffer(Buffer.from(value), path)
  zip.addFile(join(dir, 'Echo.exe'), 'Echo.exe')
  zip.addFile(join(dir, 'server.cjs'), 'runtime/server.cjs')
  zip.addFile(join(dir, 'embeddingWorker.cjs'), 'runtime/embeddingWorker.cjs')
  zip.addFile(process.execPath, 'runtime/node.exe')
  zip.addFile('LICENSE', 'LICENSE.txt')
  zip.addFile('packaging/windows/licenses/GPL-3.0.txt', 'licenses/GPL-3.0.txt')
  zip.addFile('packaging/windows/licenses/LGPL-3.0.txt', 'licenses/LGPL-3.0.txt')
  for (const file of ['E5-LICENSE.txt', 'ONNXRUNTIME-LICENSE.txt', 'ONNXRUNTIME-NOTICES.txt'])
    zip.addFile(join('packaging/windows/licenses', file), 'licenses/' + file)
  addText('licenses/THIRD-PARTY.txt', thirdParty)
  addText('licenses/NODE-LICENSE.txt', license)
  addText('시작하기.txt', '\ufeff' + text('packaging/windows/start.txt'))

  // Only the explicitly selected JS/native dependencies and published static assets are shipped.
  function include(root, dest, patterns) {
    for (const file of globSync(patterns, { cwd: root })) {
      const src = join(root, file)
      if (!lstatSync(src).isFile() || realpathSync(src) !== resolve(src))
        throw Error('패키지에 일반 파일만 넣을 수 있습니다. ' + src)
      zip.addFile(src, dest + '/' + file.split(sep).join('/'))
    }
  }
  include('dist', 'runtime/dist', [
    'index.html',
    'echo.svg',
    'assets/{index,component,transcript,pdf,epub,Pretendard-Regular}-*.js',
    'assets/index-*.css',
    'assets/PretendardVariable-*.woff2',
    'art/{frequency,ivy,luna,moon,north,red,sea,spring,zero}.webp',
  ])
  include('manual/dist', 'runtime/manual', [
    '*.html',
    'manual.css',
    'manual.js',
    'search-data.js',
    'echo.svg',
    'radio.webp',
    'font.woff2',
    'font-license.txt',
    'icons-license.txt',
    'images/*.jpg',
  ])
  include(modelDirectory, 'runtime/' + modelDirectory, modelFiles.map(({ name }) => name))
  // The worker embeds the JS tokenizer. Keep the ONNX binding's relative require paths intact.
  include('node_modules/onnxruntime-common', 'runtime/node_modules/onnxruntime-common', [
    'package.json',
    'dist/cjs/package.json',
    'dist/cjs/*.js',
  ])
  include('node_modules/onnxruntime-node', 'runtime/node_modules/onnxruntime-node', [
    'package.json',
    'dist/*.js',
    'bin/napi-v6/win32/x64/onnxruntime_binding.node',
    'bin/napi-v6/win32/x64/onnxruntime.dll',
  ])
  for (const pkg of native) {
    include('node_modules/' + pkg, 'runtime/node_modules/' + pkg, [
      'package.json',
      'versions.json',
      '*.cjs',
      '*.js',
      'dist/*.cjs',
      '{classes,functions,internal,ranges,lib}/*.js',
      'lib/*.node',
      'lib/*.dll',
    ])
  }
  const archive = join(dir, name)
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(archive))
  const hash = createHash('sha256').update(readFileSync(archive)).digest('hex')
  const checksum = hash + '  ' + name + '\n'
  writeFileSync(archive + '.sha256', checksum)
  renameSync(archive, join('release', name))
  renameSync(archive + '.sha256', join('release', name + '.sha256'))
  console.log(checksum.trim())
}

mkdirSync('release', { recursive: true })
const output = realpathSync('release')
const stage = mkdtempSync(join(output, '.echo-build-'))
try {
  await pack(stage)
} finally {
  if (dirname(realpathSync(stage)) === output) rmSync(stage, { recursive: true, force: true })
}
