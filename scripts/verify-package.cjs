const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const metadata = require('../package.json');
const archive = path.join(root, 'artifacts', `${metadata.name}-${metadata.version}.tgz`);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'simplisafe-package-'));
try {
    execFileSync('npm', ['install', '--prefix', temporary, '--omit=dev', '--save-exact', archive],
        { cwd: root, stdio: 'inherit', timeout: 180000 });
    const installed = path.join(temporary, 'node_modules', metadata.name);
    assert.equal(require(path.join(installed, 'package.json')).version, metadata.version);
    assert.ok(fs.existsSync(path.join(installed, 'npm-shrinkwrap.json')));
    assert.ok(fs.existsSync(path.join(installed, 'config.schema.json')));
    const requirePlugin = createRequire(path.join(installed, 'package.json'));
    const ffmpeg = requirePlugin('ffmpeg-for-homebridge');
    const requireFfmpeg = createRequire(requirePlugin.resolve('ffmpeg-for-homebridge'));
    const tar = requireFfmpeg.resolve('tar');
    assert.ok(tar.startsWith(fs.realpathSync(path.join(temporary, 'node_modules')) + path.sep));
    const resolvedTarVersion = requireFfmpeg('tar/package.json').version;
    assert.equal(resolvedTarVersion, metadata.overrides['ffmpeg-for-homebridge'].tar);
    if (process.platform === 'linux') {
        const ffmpegPackage = path.dirname(requirePlugin.resolve('ffmpeg-for-homebridge'));
        assert.equal(ffmpeg, path.join(ffmpegPackage, 'ffmpeg'),
            'FFmpeg must come from the fresh package install');
        const version = execFileSync(ffmpeg, ['-version'], { encoding: 'utf8', timeout: 15000 });
        console.log(`FFmpeg on ${process.platform}/${process.arch} with tar ${resolvedTarVersion}: ${version.split('\n')[0]}`);
        execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x32:r=1',
            '-frames:v', '1', '-f', 'null', '-'], { stdio: 'inherit', timeout: 15000 });
    }
    let registrations = 0;
    require(installed).default({
        hap: { uuid: {} },
        registerPlatform: () => { registrations++; },
    });
    assert.equal(registrations, 1);
    const cli = execFileSync(process.execPath, [path.join(installed, 'bin', 'run'), '--version'],
        { encoding: 'utf8', timeout: 15000 });
    assert.ok(cli.includes(metadata.version));
    execFileSync(process.execPath, ['--test', '--test-timeout=15000',
        'test/requestPerformance.test.cjs', 'test/httpRetry.test.cjs', 'test/uiServer.test.cjs'],
    {
        cwd: root,
        env: { ...process.env, SIMPLISAFE_HTTP_TEST_ROOT: installed, SIMPLISAFE_UI_TEST_ROOT: installed },
        stdio: 'inherit',
        timeout: 60000,
    });
} finally {
    fs.rmSync(temporary, { recursive: true, force: true });
}
