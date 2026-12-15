const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Instantiate the host's API in the test harness without starting a bridge.
// These checks use the supported Homebridge 2 host's real HAP.
const { HomebridgeAPI } = require(path.join(path.dirname(require.resolve('homebridge')), 'api.js'));
const initialize = require('../dist').default;
const StreamingDelegate = require('../dist/lib/streamingDelegate').default;
const LiveKitSource = require('../dist/lib/liveKitSource').default;

test('plugin registers against the real Homebridge API', () => {
    const api = new HomebridgeAPI();
    const registrations = [];
    api.on('registerPlatform', (...args) => registrations.push(args));
    initialize(api);
    assert.equal(registrations.length, 1);
    const [name, constructor, plugin] = registrations[0];
    assert.equal(name, 'SimpliSafe 3');
    assert.equal(typeof constructor, 'function');
    assert.equal(plugin, 'homebridge-simplisafe3');
});

for (const provider of ['legacy', 'livekit']) {
    test(`${provider} camera configures with the real Homebridge camera controller`, async t => {
        const api = new HomebridgeAPI();
        const delegate = new StreamingDelegate({
            api,
            simplisafe: { isBlocked: false },
            log: Object.assign(() => {}, { error: () => {} }),
            cameraOptions: null,
            cameraDetails: {
                uuid: 'test-camera',
                cameraSettings: {
                    admin: { fps: 20, bitRate: 300 },
                    pictureQuality: '720p',
                    cameraName: 'Test camera',
                },
            },
            getStreamProvider: () => provider,
            isUnsupported: () => false,
        });
        const accessory = new api.platformAccessory('Test camera', api.hap.uuid.generate(`ss3-test-${provider}`));
        accessory.configureController(delegate.controller);
        assert.equal(accessory.services.filter(service => service.UUID === api.hap.Service.CameraRTPStreamManagement.UUID).length, 2);
        t.after(() => delegate.dispose());
        const sessionID = api.hap.uuid.generate('ss3-stream');
        const sessionBuffer = Buffer.from(sessionID.replaceAll('-', ''), 'hex');
        if (provider === 'livekit') {
            t.mock.method(LiveKitSource.prototype, 'connect', async () => {});
        }
        const response = await new Promise((resolve, reject) => {
            delegate.prepareStream({
                sessionID,
                targetAddress: '127.0.0.1',
                video: { port: 5010, srtp_key: Buffer.alloc(16), srtp_salt: Buffer.alloc(14) },
            }, (error, result) => error ? reject(error) : resolve(result));
        });
        assert.equal(response.video.port, 5010);
        assert.ok(delegate.pendingSessions[sessionID.toLowerCase()]);
        if (provider === 'livekit') {
            await new Promise((resolve, reject) => {
                delegate.handleStreamRequest({ sessionID, type: 'start' }, error => error ? reject(error) : resolve());
            });
            assert.ok(delegate.liveKitSessions[sessionID.toLowerCase()]);
        }
        await new Promise((resolve, reject) => {
            delegate.handleStreamRequest({ sessionID: sessionBuffer, type: 'stop' }, error => error ? reject(error) : resolve());
        });
        assert.equal(delegate.pendingSessions[sessionID.toLowerCase()], undefined);
        assert.equal(delegate.liveKitSessions[sessionID.toLowerCase()], undefined);
        accessory.removeController(delegate.controller);
    });
}
