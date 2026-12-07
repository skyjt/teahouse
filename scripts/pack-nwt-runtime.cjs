// Assemble and exercise the offline native endpoint before the platform signs or archives the app.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { Arch } = require('builder-util')

module.exports = ({ appOutDir, arch, packager }) => {
  const root = packager.projectDir
  const output = join(packager.getResourcesDir(appOutDir), 'nwt')
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    join(root, 'scripts', 'prepare-nwt-native.py'), '--package-dir', output, '--arch', Arch[arch]
  ], { cwd: root, stdio: 'inherit' })
  if (process.platform === 'linux') {
    process.umask(0o022)
    execFileSync('chmod', ['-R', 'a+rX', appOutDir])
  }
}
