// Separate Debian identity and installation paths allow side-by-side manual testing.
const { execFileSync } = require('node:child_process')
const base = require('../package.json').build
// fpm also creates the menu entry and package root with this process's umask.
process.umask(0o022)
const executable = 'teahouse-nwt-test'
module.exports = {
  ...base,
  appId: 'com.pantry.nwt-test',
  extraMetadata: { homepage: 'https://github.com/skyjt/teahouse' },
  productName: 'TeahouseNwtTest',
  extraResources: [{ from: 'build/nwt-runtime', to: 'nwt', filter: ['*.py', 'enet.so', 'ENet-LICENSE'] }],
  linux: {
    ...base.linux, executableName: executable,
    desktop: { ...base.linux.desktop, Name: '茶话间内网通测试版', StartupWMClass: executable }
  },
  deb: { ...base.deb, packageName: executable, depends: [...base.deb.depends, 'python3 (>= 3.7)'] },
  afterPack: ({ appOutDir }) => execFileSync('chmod', ['-R', 'a+rX', appOutDir])
}
