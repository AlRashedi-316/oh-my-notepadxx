import { readdir, readFile, writeFile, mkdir, cp, access } from 'node:fs/promises'
import { resolve, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'

// Explicit serial QA utility; never invoked by tests. Abort rather than publish
// a candidate if another source owner edits build inputs during the build.
const destination = process.argv[2]
if (!destination) throw new Error('Expected a fresh snapshot directory')
try { await access(destination); throw new Error('Snapshot directory already exists') }
catch (error) { if (error.code !== 'ENOENT') throw error }
const root = process.cwd()
async function tree(path) {
  const files = []
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = resolve(path, entry.name)
    if (entry.isDirectory()) files.push(...await tree(child))
    else if (entry.isFile()) files.push(child)
  }
  return files
}
async function hashes(files, base) {
  return Object.fromEntries(await Promise.all(files.sort().map(async file => [relative(base, file), createHash('sha256').update(await readFile(file)).digest('hex')])))
}
async function sourceIdentity() {
  const rootFiles = (await readdir(root)).filter(name => /^(package\.json|.*lock.*|tsconfig.*\.json|vite\.config\.ts|index\.html)$/.test(name))
  const files = [...await tree(resolve(root, 'src')), ...await tree(resolve(root, 'public')), ...rootFiles.map(name => resolve(root, name))]
  return hashes(files, root)
}
const before = await sourceIdentity()
await new Promise((resolve, reject) => {
  const child = spawn('npm', ['run', 'build'], { stdio: 'inherit' })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Serial build failed: ${code}`)))
})
const after = await sourceIdentity()
if (JSON.stringify(before) !== JSON.stringify(after)) {
  console.error('BUILD INPUTS CHANGED:', [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => before[name] !== after[name]))
  throw new Error('Do not publish this mutable-input build; repeat after the source owners settle')
}
await mkdir(destination, { recursive: true })
await cp(resolve(root, 'dist'), resolve(destination, 'dist'), { recursive: true })
const artifacts = await hashes(await tree(resolve(destination, 'dist')), resolve(destination, 'dist'))
const identity = { source: before, sourceSHA256: createHash('sha256').update(JSON.stringify(before)).digest('hex'), artifacts, created: new Date().toISOString() }
await writeFile(resolve(destination, 'identity.json'), JSON.stringify(identity, null, 2))
console.log(JSON.stringify({ destination, sourceSHA256: identity.sourceSHA256, artifacts: Object.fromEntries(['sw.js', 'pwa-safety.js', 'index.html'].map(name => [name, artifacts[name]])) }))
